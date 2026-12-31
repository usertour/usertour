import { AdminModule } from '@/modules/admin/admin.module';
import { AnalyticsModule } from '@/modules/analytics/analytics.module';
import { AppController } from '@/app.controller';
import { AppService } from '@/app.service';
import { AttributesModule } from '@/modules/attributes/attributes.module';
import { AuthModule } from '@/modules/auth/auth.module';
import { BizModule } from '@/modules/biz/biz.module';
import { ApiTokenModule } from '@/modules/api-token/api-token.module';
import config from '@/modules/common/config/config';
import { ContentModule } from '@/modules/content/content.module';
import { EnvironmentsModule } from '@/modules/environments/environments.module';
import { EventsModule } from '@/modules/events/events.module';
import { GqlConfigService } from '@/gql-config.service';
import { ProjectsModule } from '@/modules/projects/projects.module';
import { SsoModule } from '@/modules/sso/sso.module';
import { ThemesModule } from '@/modules/themes/themes.module';
import { UsersModule } from '@/modules/users/users.module';
import { UtilitiesModule } from '@/modules/utilities/utilities.module';
import { WebSocketModule } from '@/web-socket/web-socket.module';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { GraphQLModule } from '@nestjs/graphql';
import { PrismaModule } from 'nestjs-prisma';
import { AppResolver } from './app.resolver';
import { LocalizationsModule } from './modules/localizations/localizations.module';
import { TeamModule } from '@/modules/team/team.module';
import { BullModule } from '@nestjs/bullmq';
import { StripeModule } from '@golevelup/nestjs-stripe';
import { SubscriptionModule } from '@/modules/subscription/subscription.module';
import { LoggerModule } from 'nestjs-pino';
// import api from '@opentelemetry/api';
import { OpenAPIModule } from './openapi/openapi.module';
import { ApiModule } from './api/api.module';
import { McpModule } from './mcp/mcp.module';
import { OAuthModule } from '@/modules/oauth/oauth.module';
import { IntegrationsModule } from '@/modules/integrations/integrations.module';
import { WebhooksModule } from '@/modules/webhooks/webhooks.module';
import { FilesModule } from '@/modules/files/files.module';
import { LicenseModule } from '@/modules/license/license.module';
import { CommonModule } from '@/modules/common/common.module';
import { EmailModule } from '@/modules/email/email.module';
import { HealthModule } from '@/modules/health/health.module';
import { AuditModule } from '@/modules/audit/audit.module';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { loggingMiddleware } from 'nestjs-prisma';
import { Logger } from '@nestjs/common';

@Module({
  imports: [
    ConfigModule.forRoot({
      load: [config],
      isGlobal: true,
      cache: true,
      expandVariables: true,
    }),
    PrismaModule.forRoot({
      isGlobal: true,
      prismaServiceOptions: {
        middlewares: [
          ...(process.env.ENABLE_PRISMA_LOGGING === 'true'
            ? [
                loggingMiddleware({
                  logger: new Logger('PrismaMiddleware'),
                  logLevel: 'log',
                }),
              ]
            : []),
        ],
        prismaOptions: {
          // An interactive transaction waits 2s for a pool connection and
          // may run 5s by default, while a plain query waits the pool's 10s.
          // The identify and group writes run inside one since ADR 0017 (the
          // row lock needs it) and must not fail sooner than a plain query
          // would when the pool is busy: on the socket path the failure the
          // SDK can recover from is the queue's 10s timeout (no answer, so
          // the write is replayed), not a Prisma error (answered `false`,
          // which the SDK takes for a refusal). Both limits therefore sit
          // above the queue's budget.
          transactionOptions: { maxWait: 10_000, timeout: 15_000 },
          // Engine-level query event so SQL inside $transaction(callback) is also visible.
          // Middleware cannot intercept transactional operations.
          log:
            process.env.ENABLE_PRISMA_LOGGING === 'true'
              ? [{ emit: 'event', level: 'query' }]
              : undefined,
        },
      },
    }),
    LoggerModule.forRootAsync({
      useFactory: () => {
        // Set log level based on environment
        // Production: 'info' (excludes debug logs)
        // Development: 'debug' (includes all logs)
        // Can be overridden by LOG_LEVEL environment variable
        const logLevel =
          process.env.LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug');

        return {
          pinoHttp: {
            redact: {
              paths: ['pid', 'hostname', 'req.headers'],
              remove: true,
            },
            autoLogging: false,
            genReqId: () => undefined,
            customSuccessObject: (req) => ({
              env: process.env.NODE_ENV,
              uid: (req as any).user?.id || 'anonymous',
            }),
            level: logLevel,
            transport:
              process.env.NODE_ENV !== 'production' ? { target: 'pino-pretty' } : undefined,
            // A log platform reads `level` as a word (debug, info, warn,
            // error); pino writes the number, and a number lands in info.
            // pino-pretty renders the word the same way as the number.
            formatters: { level: (label: string) => ({ level: label }) },
          },
        };
      },
    }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        connection: {
          host: configService.get('redis.host'),
          port: configService.get('redis.port'),
          username: configService.get('redis.username') || undefined,
          family: 0,
          password: configService.get('redis.password') || undefined,
          tls: configService.get('redis.tls') ? {} : undefined,
          db: configService.get<number>('redis.db') ?? 0,
        },
      }),
      inject: [ConfigService],
    }),
    EventEmitterModule.forRoot(),
    (StripeModule as any).forRootAsync(StripeModule, {
      imports: [ConfigModule],
      useFactory: async (configService: ConfigService) => ({
        apiKey: configService.get('stripe.apiKey'),
        webhookConfig: {
          stripeSecrets: {
            account: configService.get('stripe.webhookSecret.account'),
            accountTest: configService.get('stripe.webhookSecret.accountTest'),
          },
          requestBodyProperty: 'rawBody',
        },
      }),
      inject: [ConfigService],
    }),
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      useClass: GqlConfigService,
    }),
    HttpModule,
    WebSocketModule,
    AuthModule,
    ApiTokenModule,
    UsersModule,
    ContentModule,
    EnvironmentsModule,
    ProjectsModule,
    SsoModule,
    UtilitiesModule,
    ThemesModule,
    AttributesModule,
    EventsModule,
    BizModule,
    AnalyticsModule,
    LocalizationsModule,
    TeamModule,
    SubscriptionModule,
    IntegrationsModule,
    WebhooksModule,
    FilesModule,
    AuditModule,
    LicenseModule,
    OpenAPIModule,
    ApiModule,
    McpModule,
    OAuthModule,
    CommonModule,
    EmailModule,
    HealthModule,
    AdminModule,
  ],
  controllers: [AppController],
  providers: [AppService, AppResolver],
})
export class AppModule {}
