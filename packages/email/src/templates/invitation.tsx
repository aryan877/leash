import { Button, Section, Text } from "@react-email/components";
import { Layout, styles } from "./layout";

export interface InvitationEmailProps {
  appUrl: string;
  url: string;
  organizationName: string;
  inviterName: string;
  inviterEmail: string;
  role: string;
}

const roleCopy: Record<string, string> = {
  owner: "an owner, with full control",
  admin: "an admin: members, agent tokens, Flagsmith and policies",
  approver: "an approver: you'll answer agents when they ask for a risky power",
  member: "a member, with read access to everything",
};

export function InvitationEmail(p: InvitationEmailProps) {
  return (
    <Layout
      appUrl={p.appUrl}
      preview={`${p.inviterName} invited you to ${p.organizationName} on Leash`}
      footer={`This invitation was sent to you by ${p.inviterName} (${p.inviterEmail}). It expires in 7 days. If you weren't expecting it, you can ignore this email.`}
    >
      <Text style={styles.heading}>Join {p.organizationName} on Leash</Text>
      <Text style={styles.text}>
        <strong style={{ color: "#000" }}>{p.inviterName}</strong> invited you to{" "}
        <strong style={{ color: "#000" }}>{p.organizationName}</strong> as{" "}
        {roleCopy[p.role] ?? p.role}.
      </Text>
      <Section style={{ margin: "24px 0" }}>
        <Button href={p.url} style={styles.primary}>
          Accept invitation
        </Button>
      </Section>
      <Text style={{ ...styles.muted, wordBreak: "break-all" }}>Or open this link: {p.url}</Text>
    </Layout>
  );
}

InvitationEmail.PreviewProps = {
  appUrl: "http://localhost:5190",
  url: "http://localhost:5190/invite/inv_123",
  organizationName: "Acme Rentals",
  inviterName: "Aryan",
  inviterEmail: "aryan@leash.local",
  role: "approver",
} satisfies InvitationEmailProps;
