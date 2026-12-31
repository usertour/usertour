import { Test } from '@nestjs/testing';
import { EmailModule } from '../email.module';
import { EmailService } from '../services/email.service';
import { EmailConfigGuard } from './email-config.guard';

describe('EmailConfigGuard', () => {
  it('is exported for consumers and checks only the transport capability', async () => {
    const transport = { isConfigured: true };
    const module = await Test.createTestingModule({
      imports: [EmailModule],
      providers: [{ provide: 'guard', useExisting: EmailConfigGuard }],
    })
      .overrideProvider(EmailService)
      .useValue(transport)
      .compile();

    try {
      const guard = module.get<EmailConfigGuard>('guard');
      expect(guard.canActivate()).toBe(true);
      transport.isConfigured = false;
      expect(() => guard.canActivate()).toThrow(expect.objectContaining({ code: 'E0020' }));
    } finally {
      await module.close();
    }
  });
});
