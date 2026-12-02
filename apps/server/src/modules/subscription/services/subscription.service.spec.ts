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
