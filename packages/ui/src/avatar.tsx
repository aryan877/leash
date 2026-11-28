import { cn } from "./cn";

const initials = (name: string) =>
  name
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "?";

export interface AvatarProps {
  name: string;
  image?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}

const sizes = {
  xs: "size-4 text-[8px]",
  sm: "size-5 text-[9px]",
  md: "size-6 text-[10px]",
  lg: "size-8 text-12",
};

/** A person: their picture, or monochrome initials (no gradients). */
export function Avatar({ name, image, size = "md", className }: AvatarProps) {
  return image ? (
    <img
      src={image}
      alt=""
      className={cn("shrink-0 rounded-full object-cover", sizes[size], className)}
    />
  ) : (
    <span
      aria-hidden
      title={name}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full bg-gray-300 font-semibold text-gray-1000 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)]",
        sizes[size],
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

/** Avatar + name, for "approved by" style attributions. */
export function Person({
  name,
  image,
  size = "sm",
  className,
}: AvatarProps & { className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <Avatar name={name} image={image} size={size} />
      <span className="truncate text-gray-1000">{name}</span>
    </span>
  );
}
