import { Heading, Text } from '@react-email/components';
import { headingStyle, paragraphStyle } from '../common-style';
import { EmailLayout } from '../components/layout';

export interface ProjectDeletedEmailProps {
  projectName: string;
  /** Who deleted it, e.g. "Jane Doe (jane@acme.com)". */
  deletedBy: string;
  deletedAt: Date;
  /** When the purge may erase the data; it runs on or after this moment. */
  purgeAfter: Date;
  /** The subscription was scheduled to cancel when the project was deleted. */
  subscriptionCancellationScheduled: boolean;
}

// The server's clock is UTC; the recipient's time zone is unknown.
const formatDate = (date: Date) =>
  date.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
const formatDateTime = (date: Date) =>
  `${date.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' })} UTC`;

export const subject = (props: ProjectDeletedEmailProps): string =>
  `${props.projectName} was deleted on Usertour`;

export const ProjectDeletedEmail = (props: ProjectDeletedEmailProps) => {
  const { projectName, deletedBy, deletedAt, purgeAfter, subscriptionCancellationScheduled } =
    props;

  return (
    <EmailLayout
      preview={`${deletedBy} deleted ${projectName}`}
      reason={`You're receiving this because you're the owner or an admin of ${projectName}.`}
    >
      <Heading style={headingStyle}>Project deleted</Heading>
      <Text style={paragraphStyle}>
        {deletedBy} deleted the project {projectName} on {formatDateTime(deletedAt)}. It's no longer
        available to anyone on the team, and Usertour.js has stopped showing its content in your
        app.
      </Text>
      <Text style={paragraphStyle}>
        Its environments, content, users, companies and analytics will be permanently erased after{' '}
        {formatDate(purgeAfter)}. A deleted project can't be restored.
      </Text>
      {subscriptionCancellationScheduled ? (
        <Text style={paragraphStyle}>
          The project's subscription was already scheduled to end. We're processing the cancellation
          now. There's no refund for the remainder of the billing period.
        </Text>
      ) : null}
      <Text style={paragraphStyle}>
        Weren't expecting this? Check with the person who deleted it. If it was done from your
        account without you, change your password right away.
      </Text>
    </EmailLayout>
  );
};

ProjectDeletedEmail.PreviewProps = {
  projectName: 'Acme',
  deletedBy: 'Jane Doe (jane@acme.com)',
  deletedAt: new Date('2026-12-11T02:49:00Z'),
  purgeAfter: new Date('2026-12-18T02:49:00Z'),
  subscriptionCancellationScheduled: true,
} satisfies ProjectDeletedEmailProps;

export default ProjectDeletedEmail;
