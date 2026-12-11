import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import Stripe from 'stripe';
import { InjectStripeClient, StripeWebhookHandler } from '@golevelup/nestjs-stripe';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import { CreateSubscriptionParam, SubscriptionInterval } from '../types/subscription.type';
import type { SubscriptionPlanType } from '../types/subscription-plan-type.type';
import { Subscription, Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { QUEUE_CHECK_CANCELED_SUBSCRIPTIONS } from '../constants/check-canceled-subscriptions-queue.constant';
import { PrismaService } from 'nestjs-prisma';
import { ParamsError } from '@/modules/common/errors/errors';
import type { SubscriptionPlan } from '@prisma/client';
import { parseSubscriptionPlan } from '../utils/subscription-plan.util';
import { PROJECT_DELETED } from '@/modules/projects/constants/project-deleted.constant';
import type { ProjectDeletedPayload } from '@/modules/projects/types/project-deleted-payload.type';

// Stripe keeps a Checkout page payable for 24 hours unless expires_at says
// otherwise, and createCheckoutSession leaves it unset.
const CHECKOUT_LIFETIME_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class SubscriptionService implements OnModuleInit {
  private logger = new Logger(SubscriptionService.name);
  private readonly INIT_TIMEOUT = 10000; // 10 seconds timeout

  constructor(
    protected readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @InjectStripeClient() private readonly stripeClient: Stripe,
    @InjectQueue(QUEUE_CHECK_CANCELED_SUBSCRIPTIONS)
    private readonly checkCanceledSubscriptionsQueue: Queue,
  ) {}

  async onModuleInit() {
    const initPromise = this.setupSubscriptionCheckJobs();
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => {
        reject(`Subscription cronjob timed out after ${this.INIT_TIMEOUT}ms`);
      }, this.INIT_TIMEOUT);
    });

    try {
      await Promise.race([initPromise, timeoutPromise]);
      this.logger.log('Subscription cronjob scheduled successfully');
    } catch (error) {
      this.logger.error(`Failed to schedule subscription cronjob: ${error}`);
      throw error;
    }
  }

  private async setupSubscriptionCheckJobs() {
    // Remove any existing recurring jobs
    const existingJobs = await this.checkCanceledSubscriptionsQueue.getJobSchedulers();
    await Promise.all(
      existingJobs.map((job) => this.checkCanceledSubscriptionsQueue.removeJobScheduler(job.id)),
    );

    // Add the new recurring job with concurrency options
    await this.checkCanceledSubscriptionsQueue.add(
      'check-canceled',
      {},
      {
        repeat: {
          pattern: '0 * * * *', // Run every hour
        },
        removeOnComplete: true,
        removeOnFail: false,
        // Add job options for distributed environment
        jobId: 'check-canceled-subscriptions', // Unique job ID to prevent duplicates
        attempts: 3, // Number of retry attempts
        backoff: {
          type: 'exponential',
          delay: 1000, // Initial delay in milliseconds
        },
      },
    );

    this.logger.log('Canceled subscriptions check job scheduled');
  }

  async createCheckoutSession(
    userId: string,
    projectId: string,
    planType: SubscriptionPlanType,
    interval: SubscriptionInterval,
  ) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new ParamsError(`No project found for id: ${projectId}`);
    }
    const owner = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!owner) {
      throw new ParamsError(`No owner found for project: ${projectId}`);
    }

    const plan = await this.prisma.subscriptionPlan.findFirst({
      where: { planType, interval },
    });
    if (!plan) {
      throw new ParamsError(`No plan found for plan type: ${planType}`);
    }
    const lookupKey = plan.lookupKey;

    const prices = await this.stripeClient.prices.list({
      lookup_keys: [lookupKey],
      expand: ['data.product'],
    });
    if (prices.data.length === 0) {
      throw new ParamsError(`No prices found for lookup key: ${lookupKey}`);
    }

    // Try to find or create customer
    let customerId = project.customerId;

    if (!customerId && owner?.email) {
      // Search for existing customers with this email
      const existingCustomers = await this.stripeClient.customers.list({
        email: owner.email,
        limit: 1,
      });

      if (existingCustomers.data.length > 0) {
        // Use existing customer if found
        customerId = existingCustomers.data[0].id;

        // Update project with the found customerId
        await this.prisma.project.update({
          where: { id: projectId },
          data: { customerId },
        });
      }
    }

    const price = prices.data[0];

    // Invoices, the renewal ones included, take the customer's name, address
    // and tax IDs from the Stripe Customer, not from the payment page. A new
    // Customer is created from what the page collects; an existing one keeps
    // its record unless the session is allowed to update it.
    const customerParams: Pick<
      Stripe.Checkout.SessionCreateParams,
      'customer' | 'customer_update' | 'customer_email'
    > = customerId
      ? { customer: customerId, customer_update: { address: 'auto', name: 'auto' } }
      : { customer_email: owner.email };

    const session = await this.stripeClient.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: price.id, quantity: 1 }],
      success_url: this.configService.get('stripe.sessionSuccessUrl'),
      cancel_url: this.configService.get('stripe.sessionCancelUrl'),
      client_reference_id: projectId,
      // Ties the subscription itself, not just this page, to the project.
      subscription_data: { metadata: { projectId } },
      allow_promotion_codes: true,
      // The billing address goes on every invoice; the tax ID form shows in
      // the countries Stripe supports it for, with the legal business name.
      billing_address_collection: 'required',
      tax_id_collection: { enabled: true },
      // Stripe Tax prices the tax from the billing address where the account
      // holds a registration and marks the reverse charge for business
      // customers with a tax ID. The subscription keeps the setting.
      automatic_tax: { enabled: true },
      ...customerParams,
    });

    await this.prisma.$transaction(async (prisma) => {
      await prisma.checkoutSession.create({
        data: {
          projectId,
          sessionId: session.id,
          lookupKey,
        },
      });

      // Only update if customer ID changed
      if (!project.customerId || project.customerId !== session.customer) {
        await prisma.project.update({
          where: { id: projectId },
          data: { customerId: session.customer as string },
        });
      }
    });

    return session;
  }

  async createPortalSession(userId: string, projectId: string) {
    const project = await this.prisma.project.findUnique({ where: { id: projectId } });
    if (!project) {
      throw new ParamsError(`No project found for id: ${projectId}`);
    }
    const owner = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!owner) {
      throw new ParamsError(`No owner found for project: ${projectId}`);
    }

    let customerId = project.customerId;
    if (!customerId) {
      // Check if email exists before searching
      if (!owner?.email) {
        throw new ParamsError(`User ${owner?.id} has no email address`);
      }

      // Search for existing customers with this email
      const existingCustomers = await this.stripeClient.customers.list({
        email: owner.email,
        limit: 1,
      });

      if (existingCustomers?.data?.length > 0) {
        // Use existing customer if found
        customerId = existingCustomers.data[0]?.id;

        // Update project with the found customerId
        await this.prisma.project.update({
          where: { id: projectId },
          data: { customerId },
        });
      } else {
        throw new ParamsError(`No customer found for user ${owner?.id}`);
      }
    }

    const session = await this.stripeClient.billingPortal.sessions.create({
      customer: customerId,
      return_url: this.configService.get('stripe.portalReturnUrl'),
    });
    return session;
  }

  async getSubscription(subscriptionId: string) {
    return this.prisma.subscription.findUnique({
      where: { subscriptionId },
    });
  }

  async createSubscription(projectId: string, param: CreateSubscriptionParam) {
    this.logger.log(`Creating subscription for project ${projectId}: ${JSON.stringify(param)}`);

    return this.prisma.$transaction(async (prisma) => {
      const existingSub = await prisma.subscription.findUnique({
        where: { subscriptionId: param.subscriptionId },
      });
      if (existingSub) {
        this.logger.log(`Subscription ${param.subscriptionId} already exists`);
        return existingSub;
      }

      // Create a new subscription if needed
      const sub = await prisma.subscription.create({
        data: {
          subscriptionId: param.subscriptionId,
          lookupKey: param.lookupKey,
          planType: param.planType,
          interval: param.interval,
          projectId,
          status: param.status,
        },
      });

      // Update project's subscriptionId
      await prisma.project.update({
        where: { id: projectId },
        data: { subscriptionId: param.subscriptionId, customerId: param.customerId },
      });

      return sub;
    });
  }

  async cancelSubscription(sub: Subscription) {
    await this.prisma.$transaction(async (prisma) => {
      // Mark the subscription as canceled
      await prisma.subscription.update({
        where: { subscriptionId: sub.subscriptionId },
        data: { status: 'canceled' },
      });

      const project = await prisma.project.findUnique({ where: { id: sub.projectId } });
      if (!project) {
        this.logger.error(`No project found for uid ${sub.projectId}`);
        return;
      }

      // Proceed only if the project's current subscription matches the one to be canceled
      if (project.subscriptionId !== sub.subscriptionId) {
        this.logger.warn(`Subscription ${sub.subscriptionId} not valid for project ${project.id}`);
        return;
      }

      // Remove project's subscriptionId
      await prisma.project.update({
        where: { id: project.id },
        data: { subscriptionId: null },
      });
    });
  }

  async checkCanceledSubscriptions() {
    const now = new Date();
    const canceledSubscriptions = await this.prisma.subscription.findMany({
      where: {
        status: 'active',
        cancelAt: {
          lte: now,
        },
      },
    });

    for (const subscription of canceledSubscriptions) {
      this.logger.log(`Processing canceled subscription: ${subscription.subscriptionId}`);
      await this.cancelSubscription(subscription);
    }

    // Retry for deleted projects whose subscription the delete-time listener
    // couldn't end (Stripe down, process restarted) or that a checkout
    // completing during the delete attached afterwards. Purge waits on these.
    const deletedWithSubscription = await this.prisma.project.findMany({
      where: { deletedAt: { not: null }, subscriptionId: { not: null } },
      select: { id: true },
    });
    for (const project of deletedWithSubscription) {
      await this.endSubscriptionForDeletedProject(project.id);
    }
  }

  @OnEvent(PROJECT_DELETED, { async: true })
  async onProjectDeleted(payload: ProjectDeletedPayload) {
    await this.expireOpenCheckouts(payload.projectId);
    // Reads the project's current link, which a checkout completing during
    // the delete may have set after the payload was built.
    await this.endSubscriptionForDeletedProject(payload.projectId);
  }

  /**
   * Closes the payment pages a deleted project left open, so nobody can pay
   * on them after the delete. Never throws. A page missed here lapses within
   * 24 hours, and a payment on it is ended by the checkout webhook.
   */
  private async expireOpenCheckouts(projectId: string) {
    try {
      const checkouts = await this.prisma.checkoutSession.findMany({
        where: {
          projectId,
          paymentStatus: null,
          createdAt: { gte: new Date(Date.now() - CHECKOUT_LIFETIME_MS) },
        },
        select: { sessionId: true },
      });

      for (const { sessionId } of checkouts) {
        try {
          await this.stripeClient.checkout.sessions.expire(sessionId);
        } catch (error) {
          // Also hit by a page that was completed in the meantime.
          this.logger.warn(
            `Could not expire checkout session ${sessionId} of deleted project ${projectId}: ${error}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Failed to expire the checkout sessions of deleted project ${projectId}`,
        error as Error,
      );
    }
  }

  /**
   * Ends a subscription at Stripe now, without proration or a final invoice.
   * One already ended or gone counts as done.
   */
  private async cancelAtStripe(subscriptionId: string) {
    try {
      const remote = await this.stripeClient.subscriptions.retrieve(subscriptionId);
      if (remote.status !== 'canceled' && remote.status !== 'incomplete_expired') {
        await this.stripeClient.subscriptions.cancel(subscriptionId, {
          prorate: false,
          invoice_now: false,
        });
      }
    } catch (error) {
      if ((error as Stripe.errors.StripeError)?.code !== 'resource_missing') {
        throw error;
      }
    }
  }

  /**
   * A deleted project stops billing now. Only subscriptions already scheduled
   * to cancel get here (a renewing one blocks the delete), so this ends the
   * remaining period early, without a refund. Never throws: the hourly sweep
   * retries until project.subscriptionId is clear.
   */
  async endSubscriptionForDeletedProject(projectId: string) {
    try {
      const project = await this.prisma.project.findFirst({
        where: { id: projectId, deletedAt: { not: null } },
        select: { subscriptionId: true },
      });
      const subscriptionId = project?.subscriptionId;
      if (!subscriptionId) {
        return;
      }

      await this.cancelAtStripe(subscriptionId);

      const sub = await this.prisma.subscription.findUnique({ where: { subscriptionId } });
      if (sub && sub.status !== 'canceled') {
        await this.cancelSubscription(sub);
      } else {
        await this.prisma.project.updateMany({
          where: { id: projectId, subscriptionId },
          data: { subscriptionId: null },
        });
      }
      this.logger.log(`Ended subscription ${subscriptionId} of deleted project ${projectId}`);
    } catch (error) {
      this.logger.error(
        `Failed to end the subscription of deleted project ${projectId}`,
        error as Error,
      );
    }
  }

  @StripeWebhookHandler('checkout.session.completed')
  async handleCheckoutSessionCompleted(event: Stripe.Event) {
    const session = event.data.object as Stripe.Checkout.Session;
    this.logger.log(
      `Checkout session completed: ${JSON.stringify(session)}, data: ${JSON.stringify(event)}`,
    );

    if (session.payment_status !== 'paid') {
      this.logger.warn(`Checkout session ${session.id} not paid`);
      return;
    }

    const projectId = session.client_reference_id;
    const customerId = session.customer as string;
    const subscriptionId = session.subscription as string;

    const checkoutSession = await this.prisma.checkoutSession.findFirst({
      where: { sessionId: session.id },
      orderBy: { id: 'desc' },
    });

    if (!checkoutSession) {
      this.logger.error(`No checkout session found for session ${session.id}`);
      return;
    }

    if (checkoutSession.projectId !== projectId) {
      this.logger.error(`Checkout session ${session.id} does not match project ${projectId}`);
      return;
    }

    await this.prisma.checkoutSession.update({
      where: { id: checkoutSession.id },
      data: {
        paymentStatus: session.payment_status,
        subscriptionId: session.subscription as string,
      },
    });

    // Check if customerId is already associated with this user
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { customerId: true, deletedAt: true },
    });

    // Paid on a page opened before the project was deleted. The project takes
    // no new subscription, so this one would charge on with nothing behind it;
    // end it by its own ID. Throws on failure so Stripe redelivers the event.
    if (project?.deletedAt) {
      if (subscriptionId) {
        await this.cancelAtStripe(subscriptionId);
      }
      this.logger.warn(
        `Ended subscription ${subscriptionId} paid after project ${projectId} was deleted`,
      );
      return;
    }

    // Update user's customerId if it's missing or different
    if (!project?.customerId || project.customerId !== customerId) {
      await this.prisma.project.update({
        where: { id: projectId },
        data: { customerId },
      });
    }

    const plan = await this.prisma.subscriptionPlan.findFirstOrThrow({
      where: { lookupKey: checkoutSession.lookupKey },
    });

    const { planType, interval } = plan;

    await this.createSubscription(projectId, {
      planType: planType as SubscriptionPlanType,
      interval: interval as SubscriptionInterval,
      lookupKey: checkoutSession.lookupKey,
      status: 'active',
      subscriptionId,
      customerId,
    });

    this.logger.log(
      `Successfully processed checkout session ${session.id} for project ${projectId}`,
    );
  }

  @StripeWebhookHandler('customer.subscription.created')
  async handleSubscriptionCreated(event: Stripe.Event) {
    const subscription = event.data.object as Stripe.Subscription;
    this.logger.log(
      `New subscription created: ${subscription.id}, data: ${JSON.stringify(subscription)}`,
    );
  }

  @StripeWebhookHandler('customer.subscription.updated')
  async handleSubscriptionUpdated(event: Stripe.Event) {
    const subscription = event.data.object as Stripe.Subscription;
    this.logger.log(
      `Subscription updated: ${subscription.id}, data: ${JSON.stringify(subscription)}`,
    );
    const lookupKey = subscription.items.data[0].price.lookup_key;

    this.logger.log(`Lookup key: ${lookupKey}`);

    const sub = await this.prisma.subscription.findUnique({
      where: { subscriptionId: subscription.id },
    });
    if (!sub) {
      this.logger.error(`No subscription found for subscription ${subscription.id}`);
      return;
    }

    const updates: Prisma.SubscriptionUpdateInput = {};

    const planInfo = parseSubscriptionPlan(lookupKey);
    if (planInfo) {
      updates.planType = planInfo.planType;
      updates.interval = planInfo.interval;
    }

    // Track status changes
    if (subscription.status !== sub.status) {
      updates.status = subscription.status;
    }

    // Track cancellation changes
    if (subscription.cancel_at && !sub.cancelAt) {
      updates.cancelAt = new Date(subscription.cancel_at * 1000);
    } else if (!subscription.cancel_at && sub.cancelAt) {
      // Handle cancellation removal (user undid cancellation)
      updates.cancelAt = null;
    }

    if (Object.keys(updates).length > 0) {
      this.logger.log(
        `Subscription ${sub.subscriptionId} received updates: ${JSON.stringify(updates)}`,
      );
      await this.prisma.subscription.update({
        where: { subscriptionId: subscription.id },
        data: updates,
      });
    }
  }

  @StripeWebhookHandler('customer.subscription.deleted')
  async handleSubscriptionDeleted(event: Stripe.Event) {
    const subscription = event.data.object as Stripe.Subscription;
    this.logger.log(
      `Subscription deleted: ${subscription.id}, data: ${JSON.stringify(subscription)}`,
    );

    const sub = await this.prisma.subscription.findUnique({
      where: { subscriptionId: subscription.id },
    });
    if (!sub) {
      this.logger.error(`No subscription found for subscription ${subscription.id}`);
      return;
    }

    if (sub.status === 'canceled') {
      this.logger.log(`Subscription ${sub.subscriptionId} already canceled`);
      return;
    }

    await this.cancelSubscription(sub);
  }

  async getSubscriptionPlans(): Promise<SubscriptionPlan[]> {
    return this.prisma.subscriptionPlan.findMany();
  }

  async getSubscriptionByProjectId(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { subscriptionId: true },
    });
    if (!project || !project.subscriptionId) {
      throw new ParamsError(`No subscription found for project ${projectId}`);
    }

    const subscription = await this.prisma.subscription.findUnique({
      where: { subscriptionId: project.subscriptionId },
    });
    if (!subscription) {
      throw new ParamsError(`No subscription found for project ${projectId}`);
    }
    // The column is a String; this service is its only writer and writes the
    // plan vocabulary, so the row is read back as that vocabulary.
    return { ...subscription, planType: subscription.planType as SubscriptionPlanType };
  }

  async getSubscriptionUsage(projectId: string) {
    // Billing month = the current UTC calendar month, independent of the
    // server's timezone. (The old toZonedTime + startOfMonth/endOfMonth combo
    // cut the edges with the SERVER calendar — correct only on UTC machines.)
    const now = new Date();
    const firstDayOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const lastDayOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - 1);

    return this.prisma.bizSession.count({
      where: {
        projectId,
        createdAt: {
          gte: firstDayOfMonth,
          lte: lastDayOfMonth,
        },
      },
    });
  }
}
