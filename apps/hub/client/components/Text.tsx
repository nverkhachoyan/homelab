import { Children, type ReactNode } from "react";
import { Text as NativeText, type TextProps as NativeTextProps, Platform } from "react-native";
import { fontSize, type ThemeColors, useTheme } from "../theme";

export const FONT_FAMILY = Platform.select({
  web: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
});

export interface TextProps extends NativeTextProps {
  color?: keyof ThemeColors;
  size?: number;
  weight?: "400" | "500" | "600" | "700";
}

export function Text({ color = "text", size = 14, weight = "400", style, ...props }: TextProps) {
  const { colors } = useTheme();
  return (
    <NativeText
      {...props}
      style={[
        {
          color: colors[color],
          fontFamily: FONT_FAMILY,
          fontSize: fontSize(size),
          fontWeight: weight,
        },
        style,
      ]}
    />
  );
}

/** Native views crash on bare strings, so runs of text are wrapped and elements are left alone. */
export function TextOrNode({ children, ...props }: TextProps & { children: ReactNode }) {
  const groups: ReactNode[] = [];
  let text = "";
  const flush = () => {
    if (text) {
      groups.push(
        <Text key={`text-${groups.length}`} {...props}>
          {text}
        </Text>,
      );
    }
    text = "";
  };
  for (const child of Children.toArray(children)) {
    if (typeof child === "string" || typeof child === "number") {
      text += child;
    } else {
      flush();
      groups.push(child);
    }
  }
  flush();
  return groups;
}
