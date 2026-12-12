import { Heading, Text } from '@react-email/components';
import { headingStyle, paragraphStyle } from '../common-style';
import { EmailLayout } from '../components/layout';
import { MonoBlock } from '../components/mono-block';

export interface ProjectDeletionCodeEmailProps {
  /** The one-time code the owner types into the delete dialog. */
  code: string;
  projectName: string;
  expiresInMinutes: number;
}

export const subject = (props: ProjectDeletionCodeEmailProps): string =>
  `Confirm deleting ${props.projectName} on Usertour`;

export const ProjectDeletionCodeEmail = (props: ProjectDeletionCodeEmailProps) => {
  const { code, projectName, expiresInMinutes } = props;

  return (
    <EmailLayout
      preview={`Your code to delete ${projectName}`}
      reason="You're receiving this because someone signed in to your account asked to delete a project you own. If that wasn't you, don't share this code and change your password."
    >
      <Heading style={headingStyle}>Confirm project deletion</Heading>
      <Text style={paragraphStyle}>
        Enter this code to confirm deleting {projectName}. Deleting a project removes its
        environments, content, users, companies and analytics for every member of the project.
      </Text>
      <MonoBlock label="Verification code" value={code} />
      <Text style={paragraphStyle}>
        The code expires in {expiresInMinutes} minutes and works once.
      </Text>
    </EmailLayout>
  );
};

ProjectDeletionCodeEmail.PreviewProps = {
  code: '482915',
  projectName: 'Acme',
  expiresInMinutes: 15,
} satisfies ProjectDeletionCodeEmailProps;

export default ProjectDeletionCodeEmail;
