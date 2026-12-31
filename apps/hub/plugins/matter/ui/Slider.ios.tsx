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

/** The last value of a drag may arrive just after its end. */
const LATE_MS = 300;

function SystemSlider({
  label,
  labelWidth,
  min,
  max,
  step = 1,
  value,
  disabled: isDisabled,
  format,
  hideValue = false,
  onPreview,
  onCommit,
}: SliderProps) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const isEditing = useRef(false);
  const endedAt = useRef(0);
  const shown = draft ?? value;

  const preview = (next: number | null) => {
    pending.current = next;
    setDraft(next);
    onPreview?.(next);
  };
  const commit = () => {
    const next = pending.current;
    preview(null);
    if (next !== null) onCommit(next);
  };

  return (
    <View style={[styles.row, { opacity: isDisabled ? 0.6 : 1 }]}>
      <Text color="muted" size={13} style={{ minWidth: labelWidth }}>
        {label}
      </Text>
      <Host style={styles.slider} ignoreSafeArea="all">
        <NativeSlider
          value={Math.max(shown ?? min, min)}
          min={min}
          max={max}
          onValueChange={(next) => {
            const stepped = Math.round(next / step) * step;
            if (stepped === shown) return;
            if (isEditing.current) preview(stepped);
            else if (Date.now() - endedAt.current < LATE_MS) onCommit(stepped);
          }}
          onEditingChanged={(editing) => {
            isEditing.current = editing;
            if (editing) return;
            endedAt.current = Date.now();
            commit();
          }}
          modifiers={[
            tint(colors.accent),
            disabled(isDisabled),
            accessibilityLabel(label),
            accessibilityValue(format(shown)),
          ]}
        />
      </Host>
      {!hideValue && (
        <Text size={13} style={styles.value}>
          {format(shown)}
        </Text>
      )}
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
