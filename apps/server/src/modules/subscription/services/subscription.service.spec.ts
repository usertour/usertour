import { SubscriptionService } from './subscription.service';

describe('SubscriptionService.endSubscriptionForDeletedProject', () => {
  let prisma: any;
  let stripe: { subscriptions: { retrieve: jest.Mock; cancel: jest.Mock } };
  let service: SubscriptionService;

  const localSub = {
    subscriptionId: 'sub_1',
    projectId: 'project-1',
    status: 'active',
  };

  beforeEach(() => {
    prisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({ subscriptionId: 'sub_1' }),
        findUnique: jest.fn().mockResolvedValue({ id: 'project-1', subscriptionId: 'sub_1' }),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      subscription: {
        findUnique: jest.fn().mockResolvedValue({ ...localSub }),
        update: jest.fn(),
      },
      $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
    };
    stripe = {
      subscriptions: {
        retrieve: jest.fn().mockResolvedValue({ status: 'active' }),
        cancel: jest.fn().mockResolvedValue({ status: 'canceled' }),
      },
    };
    service = new SubscriptionService(prisma, {} as any, stripe as any, {} as any);
  });

  it('ends the remaining period at Stripe without refund and unlinks the project', async () => {
    await service.endSubscriptionForDeletedProject('project-1');

    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub_1', {
      prorate: false,
      invoice_now: false,
    });
    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { subscriptionId: 'sub_1' },
      data: { status: 'canceled' },
    });
    expect(prisma.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { subscriptionId: null },
    });
  });

  it('treats a subscription already gone at Stripe as ended', async () => {
    stripe.subscriptions.retrieve.mockRejectedValue({ code: 'resource_missing' });
    prisma.subscription.findUnique.mockResolvedValue({ ...localSub, status: 'canceled' });

    await service.endSubscriptionForDeletedProject('project-1');

    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
    expect(prisma.project.updateMany).toHaveBeenCalledWith({
      where: { id: 'project-1', subscriptionId: 'sub_1' },
      data: { subscriptionId: null },
    });
  });

  it('keeps the link for the hourly sweep when Stripe fails', async () => {
    stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe unavailable'));

    await expect(service.endSubscriptionForDeletedProject('project-1')).resolves.toBeUndefined();

    expect(prisma.project.update).not.toHaveBeenCalled();
    expect(prisma.project.updateMany).not.toHaveBeenCalled();
  });

  it('leaves live projects alone', async () => {
    prisma.project.findFirst.mockResolvedValue(null);

    await service.endSubscriptionForDeletedProject('project-1');

    expect(stripe.subscriptions.retrieve).not.toHaveBeenCalled();
  });
});

describe('SubscriptionService payment pages of deleted projects', () => {
  let prisma: any;
  let stripe: {
    subscriptions: { retrieve: jest.Mock; cancel: jest.Mock };
    checkout: { sessions: { expire: jest.Mock } };
  };
  let service: SubscriptionService;

  const paidEvent = {
    data: {
      object: {
        id: 'cs_1',
        payment_status: 'paid',
        client_reference_id: 'project-1',
        customer: 'cus_1',
        subscription: 'sub_late',
      },
    },
  } as any;

  beforeEach(() => {
    prisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({ subscriptionId: null }),
        findUnique: jest.fn().mockResolvedValue({ customerId: 'cus_1', deletedAt: new Date() }),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      checkoutSession: {
        findMany: jest.fn().mockResolvedValue([{ sessionId: 'cs_1' }]),
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'row-1', projectId: 'project-1', lookupKey: 'starter-monthly' }),
        update: jest.fn(),
      },
      subscription: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      subscriptionPlan: {
        findFirstOrThrow: jest.fn().mockResolvedValue({ planType: 'starter', interval: 'monthly' }),
      },
      $transaction: jest.fn((run: (tx: unknown) => unknown) => run(prisma)),
    };
    stripe = {
      subscriptions: {
        retrieve: jest.fn().mockResolvedValue({ status: 'active' }),
        cancel: jest.fn().mockResolvedValue({ status: 'canceled' }),
      },
      checkout: {
        sessions: {
          expire: jest.fn().mockResolvedValue({ status: 'expired' }),
        },
      },
    };
    service = new SubscriptionService(prisma, {} as any, stripe as any, {} as any);
  });

  it('closes the pages a deleted project left open', async () => {
    await service.onProjectDeleted({ projectId: 'project-1', environmentIds: [] });

    expect(prisma.checkoutSession.findMany).toHaveBeenCalledWith({
      where: { projectId: 'project-1', paymentStatus: null, createdAt: { gte: expect.any(Date) } },
      select: { sessionId: true },
    });
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_1');
  });

  it('still ends the attached subscription when Stripe fails on a page', async () => {
    stripe.checkout.sessions.expire.mockRejectedValue(new Error('Stripe unavailable'));
    prisma.project.findFirst.mockResolvedValue({ subscriptionId: 'sub_1' });

    await expect(
      service.onProjectDeleted({ projectId: 'project-1', environmentIds: [] }),
    ).resolves.toBeUndefined();

    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub_1', expect.anything());
  });

  it('ends a subscription paid after the project was deleted instead of attaching it', async () => {
    await service.handleCheckoutSessionCompleted(paidEvent);

    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub_late', {
      prorate: false,
      invoice_now: false,
    });
    expect(prisma.subscription.create).not.toHaveBeenCalled();
    expect(prisma.project.update).not.toHaveBeenCalled();
    expect(prisma.checkoutSession.update).toHaveBeenCalledWith({
      where: { id: 'row-1' },
      data: { paymentStatus: 'paid', subscriptionId: 'sub_late' },
    });
  });

  it('throws so Stripe redelivers when ending the late subscription fails', async () => {
    stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe unavailable'));

    await expect(service.handleCheckoutSessionCompleted(paidEvent)).rejects.toThrow(
      'Stripe unavailable',
    );
  });

  it('still subscribes a live project', async () => {
    prisma.project.findUnique.mockResolvedValue({ customerId: 'cus_1', deletedAt: null });

    await service.handleCheckoutSessionCompleted(paidEvent);

    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
    expect(prisma.subscription.create).toHaveBeenCalled();
    expect(prisma.project.update).toHaveBeenCalledWith({
      where: { id: 'project-1' },
      data: { subscriptionId: 'sub_late', customerId: 'cus_1' },
    });
  });
});
