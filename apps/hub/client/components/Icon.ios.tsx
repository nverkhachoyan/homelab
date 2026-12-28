import { SymbolView } from "expo-symbols";
import { symbolFor } from "../lib/symbols.ios";
import type { IconProps } from "./Icon";

export function Icon({ icon: Glyph, size = 16, color, opacity }: IconProps) {
  const symbol = symbolFor(Glyph);
  if (!symbol) return <Glyph size={size} color={color} opacity={opacity} />;
  return (
    <SymbolView
      accessibilityElementsHidden
      name={symbol}
      size={Math.round(size * 1.2)}
      tintColor={color}
      weight="medium"
      resizeMode="scaleAspectFit"
      style={{ opacity }}
    />
  );
}
