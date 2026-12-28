import { Host, Slider as NativeSlider } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  accessibilityValue,
  disabled,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { metrics, Text, useTheme } from "../../../client/sdk";
import { DragSlider, type SliderProps } from "./DragSlider";

function SystemSlider({
  label,
  labelWidth,
  min,
  max,
  step = 1,
  value,
  disabled: isDisabled,
  format,
  onCommit,
}: SliderProps) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const shown = draft ?? value;

  const commit = () => {
    const next = pending.current;
    pending.current = null;
    if (next !== null) void onCommit(next).finally(() => setDraft(null));
  };

  return (
    <View style={[styles.row, { opacity: isDisabled ? 0.6 : 1 }]}>
      <Text color="muted" size={13} style={{ minWidth: labelWidth }}>
        {label}
      </Text>
      <Host style={styles.slider} ignoreSafeArea="all">
        <NativeSlider
          value={shown ?? min}
          min={min}
          max={max}
          onValueChange={(next) => {
            const stepped = Math.round(next / step) * step;
            if (stepped === shown) return;
            pending.current = stepped;
            setDraft(stepped);
          }}
          onEditingChanged={(editing) => {
            if (!editing) commit();
          }}
          modifiers={[
            tint(colors.accent),
            disabled(isDisabled),
            accessibilityLabel(label),
            accessibilityValue(format(shown)),
          ]}
        />
      </Host>
      <Text size={13} style={styles.value}>
        {format(shown)}
      </Text>
    </View>
  );
}

/** The system slider cannot draw a gradient, so those tracks keep the shared one. */
export function Slider(props: SliderProps) {
  return props.track ? <DragSlider {...props} /> : <SystemSlider {...props} />;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  slider: { flex: 1, height: metrics.touchTarget },
  value: { minWidth: 52, textAlign: "right", fontVariant: ["tabular-nums"] },
});
