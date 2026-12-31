# Email for self-hosted Usertour

Usertour sends transactional mail through SMTP. For registration links, password resets and team invitations, configure SMTP **and** set `EMAIL_AUTH_ENABLED=true`. Project deletion checks and notification emails use the SMTP configuration independently.

## Configure the server

With the repository's [Docker Compose setup](../../docker-compose.yml), edit the root `.env` used by the `app` service. For other deployments, set the same environment variables on every server instance that can process email jobs.

Replace the example values with your public dashboard URL, SMTP credentials and an authorized sender. Keep credentials out of version control.

```dotenv
APP_HOMEPAGE_URL=https://app.example.org
EMAIL_AUTH_ENABLED=true
EMAIL_HOST=smtp.example.org
EMAIL_PORT=587
EMAIL_ENCRYPTION=auto
EMAIL_USER=mailer
EMAIL_PASS=replace-with-your-smtp-password
EMAIL_SENDER="Example Team <notifications@example.org>"
EMAIL_REPLY_TO=support@example.org
```

- Use the public dashboard URL without a trailing slash. Usertour appends the registration, reset and invitation paths to this value.
- `EMAIL_HOST` takes a hostname or IP address. Supply the port separately. A relay in another container must be reachable from the app container.
- Set both `EMAIL_USER` and `EMAIL_PASS`, or leave both empty for an anonymous relay. Remove line breaks from secrets. Spaces in the password are preserved.
- Set `EMAIL_SENDER` to one mailbox authorized by your provider. Replace the sample sender in [`.env.example`](../../.env.example). An empty sender uses the legacy `Usertour <support@usertour.io>` fallback and logs a warning.
- `EMAIL_REPLY_TO` is optional. Set it to one mailbox if replies should go to a different address.

### Choose encryption

| `EMAIL_ENCRYPTION` | Connection behavior |
| --- | --- |
| `auto` (default) | Uses implicit TLS on port 465, the default port. Requires STARTTLS on every other port. |
| `tls` | Starts TLS immediately on any port. |
| `starttls` | Requires a successful STARTTLS upgrade before authentication or message submission. |
| `none` | Sends in plaintext. Restrict this to a trusted, isolated relay. Anyone who can read that traffic can see credentials, codes and links. |

**Upgrading an existing installation** — Port 465 keeps its previous behavior. If your provider uses implicit TLS on another port, set `EMAIL_ENCRYPTION=tls` before upgrading. For port 587 with STARTTLS, the example above works without an encryption override.

### Run without SMTP

Leave `EMAIL_HOST`, `EMAIL_USER` and `EMAIL_PASS` empty. The server can start without email. Invitations and emailed links are unavailable, and project deletion uses project-name confirmation. If you disable email authentication, make sure administrators have another working sign-in method first.

Invalid active SMTP settings stop startup. This prevents an accidental switch to project-name confirmation. A valid configuration with an unreachable SMTP server still requires email verification for project deletion.

## Verify delivery

After updating `.env`, recreate the app container and follow its logs. Run these commands from the repository root on an existing Compose installation.

```sh
docker compose up -d --no-deps --force-recreate app
docker compose logs --follow app
```

1. Check for `email.config.invalid` or `email.config.default_sender`. Startup checks settings only. The first send opens the SMTP connection.
2. Request a password reset for a test account with a local password. Check for `email.send.success`, then check the inbox. A successful request alone does not confirm delivery. SMTP acceptance also does not guarantee inbox placement.
3. Check the sender, reply address and link destination. Confirm the link opens the correct dashboard. Avoid sharing the link or verification code in support requests.
4. If registration is enabled, verify a new test account. Send a team invitation to a mailbox you control and check the invitation link.

## Troubleshoot

| Symptom or log event | What to check |
| --- | --- |
| `E0085` | Check that `EMAIL_AUTH_ENABLED` is exactly `true` on the running server. |
| `E0020` | Check that the server received the SMTP settings. |
| `email.config.invalid` | Correct the listed fields, including the port (1–65535), encryption mode, credentials or mailbox format. |
| `email.send.failed` | Check `host`, `port`, `code`, `command` and `responseCode` when present. For `ETLS`, verify the encryption mode and certificate. For `EAUTH`, verify SMTP credentials. |
| `email.job.retrying` | A temporary failure can trigger two more attempts after about 5 and 10 seconds. Check `attempt` and `maxAttempts`. |
| `email.send.unknown` | The server may have accepted the message before disconnecting. Check the provider and inbox before requesting another message. Usertour avoids automatic resubmission. |
| `email.job.failed` | The job has stopped. Check the reported category and code. Completed and failed password reset jobs are removed immediately because they carry a reset credential. |
| `email.send.skipped` | Check the reason, such as a cooldown, expired link, consumed code or previous send. |

Only registration and password reset emails use these automatic retries. Team invitations and project deletion codes report failures immediately. A failed invite is revoked, and an unsent deletion code is cleared so the owner can try again. Project deletion notices and webhook or integration disablement notices are best effort.
