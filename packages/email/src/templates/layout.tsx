import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Img,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { CSSProperties, ReactNode } from "react";

/** Geist-flavoured email chrome: white card on a near-white canvas, black type, hairline borders. */
export const font =
  'Geist, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Helvetica, Arial, sans-serif';
export const mono = '"Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export const styles = {
  heading: {
    margin: "0 0 12px",
    fontSize: "20px",
    lineHeight: "28px",
    fontWeight: 600,
    color: "#000",
  },
  text: { margin: "0 0 16px", fontSize: "14px", lineHeight: "22px", color: "#444" },
  muted: { margin: "0", fontSize: "12px", lineHeight: "18px", color: "#8f8f8f" },
  primary: {
    display: "inline-block",
    backgroundColor: "#000",
    color: "#fff",
    fontSize: "14px",
    fontWeight: 500,
    lineHeight: "20px",
    padding: "10px 16px",
    borderRadius: "6px",
    textDecoration: "none",
  },
  secondary: {
    display: "inline-block",
    backgroundColor: "#fff",
    color: "#000",
    fontSize: "14px",
    fontWeight: 500,
    lineHeight: "20px",
    padding: "9px 15px",
    borderRadius: "6px",
    border: "1px solid #eaeaea",
    textDecoration: "none",
  },
} satisfies Record<string, CSSProperties>;

export function Layout({
  preview,
  appUrl,
  children,
  footer,
}: {
  preview: string;
  appUrl: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={{ backgroundColor: "#fafafa", margin: 0, padding: "40px 0", fontFamily: font }}>
        <Container
          style={{
            maxWidth: "520px",
            margin: "0 auto",
            backgroundColor: "#fff",
            border: "1px solid #eaeaea",
            borderRadius: "12px",
            padding: "32px",
          }}
        >
          <Section style={{ marginBottom: "24px" }}>
            <Img
              src={`${appUrl}/brand/leash-mark-email.png`}
              width="28"
              height="28"
              alt="Leash"
              style={{ display: "inline-block", verticalAlign: "middle" }}
            />
            <Text
              style={{
                display: "inline-block",
                margin: "0 0 0 8px",
                verticalAlign: "middle",
                fontSize: "16px",
                fontWeight: 600,
                letterSpacing: "-0.02em",
                color: "#000",
              }}
            >
              Leash
            </Text>
          </Section>
          {children}
          <Hr style={{ borderColor: "#eaeaea", margin: "28px 0 16px" }} />
          <Text style={styles.muted}>
            {footer ??
              "Leash puts every dangerous AI-agent power behind a Flagsmith switch: off by default, granted per task, expiring on its own."}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
