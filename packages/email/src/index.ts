import { createElement } from "react";
import { sendEmail } from "./send";
import { ApprovalRequestEmail, type ApprovalRequestEmailProps } from "./templates/approval-request";
import { InvitationEmail, type InvitationEmailProps } from "./templates/invitation";

export { type OutgoingEmail, sendEmail } from "./send";
export { ApprovalRequestEmail, type ApprovalRequestEmailProps } from "./templates/approval-request";
export { InvitationEmail, type InvitationEmailProps } from "./templates/invitation";

export const sendInvitationEmail = (to: string, props: InvitationEmailProps) =>
  sendEmail({
    to,
    subject: `${props.inviterName} invited you to ${props.organizationName} on Leash`,
    react: createElement(InvitationEmail, props),
    replyTo: props.inviterEmail,
  });

export const sendApprovalRequestEmail = (to: string | string[], props: ApprovalRequestEmailProps) =>
  sendEmail({
    to,
    subject: `${props.agentId} wants to ${props.wants}`,
    react: createElement(ApprovalRequestEmail, props),
  });
