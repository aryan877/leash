import type { CapabilityId } from "@leash/core";
import {
  DatabaseIcon,
  DatabaseZapIcon,
  ForcePushIcon,
  GitBranchIcon,
  GlobeIcon,
  KeyIcon,
  PackageIcon,
  RocketIcon,
  ServerIcon,
  ShieldAlertIcon,
  TrashIcon,
} from "@leash/icons";

const icons: Record<CapabilityId, typeof DatabaseIcon> = {
  prod_db_read: DatabaseIcon,
  prod_db_write: DatabaseZapIcon,
  infra_destroy: ServerIcon,
  prod_deploy: RocketIcon,
  git_push_protected: GitBranchIcon,
  git_rewrite: ForcePushIcon,
  bulk_delete: TrashIcon,
  secrets_read: KeyIcon,
  network_egress: GlobeIcon,
  package_publish: PackageIcon,
  leash_tamper: ShieldAlertIcon,
};

export function CapabilityIcon({
  id,
  size = 16,
  className,
}: {
  id: CapabilityId;
  size?: number;
  className?: string;
}) {
  const Icon = icons[id] ?? ServerIcon;
  return <Icon size={size} className={className} />;
}
