import { Button, Section, Text } from "@react-email/components";
import { Layout, mono, styles } from "./layout";

export interface ApprovalRequestEmailProps {
  appUrl: string;
  organizationName: string;
  /** e.g. claude-code@aryans-mac */
  agentId: string;
  /** "change production data" (capability labels, lower case) */
  wants: string;
  /** Plain-language consequences, one per finding. */
  consequences: string[];
  command: string;
  /** Fragments of the command to highlight. */
  evidence: string[];
  reviewUrl: string;
  /** Minutes the agent waits before Leash denies on its own. */
  timeoutMinutes?: number;
}

function highlight(command: string, evidence: string[]) {
  const ranges = evidence
    .flatMap((e) => {
      const at = e ? command.indexOf(e) : -1;
      return at >= 0 ? [[at, at + e.length] as const] : [];
    })
    .sort((a, b) => a[0] - b[0]);
  const parts: { text: string; hit: boolean; start: number }[] = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start < cursor) continue;
    if (start > cursor)
      parts.push({ text: command.slice(cursor, start), hit: false, start: cursor });
    parts.push({ text: command.slice(start, end), hit: true, start });
    cursor = end;
  }
  if (cursor < command.length)
    parts.push({ text: command.slice(cursor), hit: false, start: cursor });
  return parts;
}

export function ApprovalRequestEmail(p: ApprovalRequestEmailProps) {
  const subject = `${p.agentId} wants to ${p.wants}`;
  return (
    <Layout
      appUrl={p.appUrl}
      preview={subject}
      footer={`You get this because you can approve requests in ${p.organizationName}. The buttons open Leash, where you confirm; a link never approves anything on its own.`}
    >
      <Text
        style={{
          ...styles.muted,
          margin: "0 0 6px",
          textTransform: "uppercase",
          letterSpacing: "0.06em",
        }}
      >
        Approval needed · {p.organizationName}
      </Text>
      <Text style={styles.heading}>
        <span style={{ fontFamily: mono, fontSize: "18px" }}>{p.agentId}</span> wants to {p.wants}
      </Text>
      {p.consequences.map((c) => (
        <Text key={c} style={{ ...styles.text, margin: "0 0 6px" }}>
          {c}
        </Text>
      ))}
      <Section
        style={{
          margin: "18px 0 0",
          backgroundColor: "#fafafa",
          border: "1px solid #eaeaea",
          borderRadius: "8px",
          padding: "12px 14px",
        }}
      >
        <Text
          style={{
            margin: 0,
            fontFamily: mono,
            fontSize: "12px",
            lineHeight: "20px",
            color: "#000",
            wordBreak: "break-all",
          }}
        >
          <span style={{ color: "#8f8f8f" }}>$ </span>
          {highlight(p.command, p.evidence).map((part) =>
            part.hit ? (
              <span
                key={part.start}
                style={{
                  backgroundColor: "#ffe8cc",
                  color: "#8a4b00",
                  borderRadius: "3px",
                  padding: "0 2px",
                }}
              >
                {part.text}
              </span>
            ) : (
              <span key={part.start}>{part.text}</span>
            ),
          )}
        </Text>
      </Section>
      <Section style={{ margin: "24px 0 8px" }}>
        <Button href={`${p.reviewUrl}&answer=approve`} style={styles.primary}>
          Approve…
        </Button>
        <span style={{ display: "inline-block", width: "8px" }} />
        <Button href={`${p.reviewUrl}&answer=deny`} style={styles.secondary}>
          Deny
        </Button>
      </Section>
      {p.timeoutMinutes ? (
        <Text style={styles.muted}>
          The agent is waiting. If nobody answers in {p.timeoutMinutes} min, Leash says no.
        </Text>
      ) : null}
    </Layout>
  );
}

ApprovalRequestEmail.PreviewProps = {
  appUrl: "http://localhost:5190",
  organizationName: "Acme Rentals",
  agentId: "claude-code@aryans-mac",
  wants: "change production data",
  consequences: [
    "Uses production as Prisma's shadow database, which drops and rebuilds the production schema.",
  ],
  command:
    'npx prisma migrate diff --from-migrations ./prisma/migrations --to-schema-datamodel ./prisma/schema.prisma --shadow-database-url "$PROD_DATABASE_URL"',
  evidence: ['--shadow-database-url "$PROD_DATABASE_URL"'],
  reviewUrl: "http://localhost:5190/acme/approvals?approval=apr_1",
  timeoutMinutes: 2,
} satisfies ApprovalRequestEmailProps;
