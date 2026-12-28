import type { LucideIcon } from "lucide-react-native";

export interface IconProps {
  icon: LucideIcon;
  color: string;
  size?: number;
  opacity?: number;
}

export function Icon({ icon: Glyph, size = 16, ...props }: IconProps) {
  return <Glyph size={size} {...props} />;
}
