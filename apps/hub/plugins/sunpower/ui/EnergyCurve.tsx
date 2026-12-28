import { useId, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from "react-native-svg";
import { Text, type ThemeColors, useTheme } from "../../../client/sdk";
import {
  type CurveFrame,
  curvePaths,
  curveX,
  curveY,
  nearestPoint,
  toCurvePoints,
} from "../chart.js";
import type { SolarHistoryResponse } from "../types.js";
import { formatClock, formatKw } from "./format";
import { CHART_HEIGHT, ScrubSurface } from "./ScrubSurface";

interface LegendItemProps {
  color: "accent" | "warn";
  name: string;
  value: string;
  active: boolean;
}

function LegendItem({ color, name, value, active }: LegendItemProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.legendItem}>
      <View style={[styles.swatch, { backgroundColor: colors[color] }]} />
      <Text color={active ? "text" : "muted"} size={12} weight={active ? "500" : "400"}>
        {name} · {value}
      </Text>
    </View>
  );
}

function Marker({
  x,
  y,
  fill,
  colors,
}: {
  x: number;
  y: number;
  fill: string;
  colors: ThemeColors;
}) {
  return <Circle cx={x} cy={y} r={4} fill={fill} stroke={colors.surface} strokeWidth={1.5} />;
}

export function EnergyCurve({ samples }: { samples: SolarHistoryResponse["samples"] }) {
  const { colors } = useTheme();
  const gradientId = `solar-${useId().replace(/\W/g, "")}`;
  const [selected, setSelected] = useState<string | null>(null);
  const points = useMemo(() => toCurvePoints(samples), [samples]);

  if (points.length === 0) {
    return (
      <Text color="muted" size={13}>
        No production readings yet today.
      </Text>
    );
  }

  const solar = points.flatMap(({ ms, productionKw: kw }) => (kw === null ? [] : [{ ms, kw }]));
  const home = points.flatMap(({ ms, consumptionKw: kw }) => (kw === null ? [] : [{ ms, kw }]));
  const peakSolar = Math.max(0, ...solar.map(({ kw }) => kw));
  const peakHome = Math.max(0, ...home.map(({ kw }) => kw));
  const start = points[0].ms;
  const end = points[points.length - 1].ms;
  const active = points.find(({ at }) => at === selected);

  const describe = (kw: number | null | undefined, peak: number) =>
    active ? (kw == null ? "—" : formatKw(kw)) : `peak ${formatKw(peak)}`;

  const draw = (width: number) => {
    const frame: CurveFrame = {
      width,
      height: CHART_HEIGHT,
      start,
      end,
      maxKw: Math.max(peakSolar, peakHome),
    };
    const solarPaths = curvePaths(solar, frame);
    const homePaths = curvePaths(home, frame);
    const x = active ? curveX(active.ms, frame) : 0;
    return (
      <Svg width={width} height={CHART_HEIGHT}>
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.accent} stopOpacity={0.28} />
            <Stop offset="1" stopColor={colors.accent} stopOpacity={0.02} />
          </LinearGradient>
        </Defs>
        <Line
          x1={0}
          x2={width}
          y1={CHART_HEIGHT / 2}
          y2={CHART_HEIGHT / 2}
          stroke={colors.border}
          strokeDasharray="2 3"
        />
        {solarPaths && (
          <>
            <Path d={solarPaths.area} fill={`url(#${gradientId})`} />
            <Path
              d={solarPaths.line}
              fill="none"
              stroke={colors.accent}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
        {homePaths && (
          <Path
            d={homePaths.line}
            fill="none"
            stroke={colors.warn}
            strokeWidth={1.75}
            strokeDasharray="4 3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {active && (
          <>
            <Line x1={x} x2={x} y1={0} y2={CHART_HEIGHT} stroke={colors.borderStrong} />
            {active.productionKw !== null && (
              <Marker
                x={x}
                y={curveY(active.productionKw, frame)}
                fill={colors.accent}
                colors={colors}
              />
            )}
            {active.consumptionKw !== null && (
              <Marker
                x={x}
                y={curveY(active.consumptionKw, frame)}
                fill={colors.warn}
                colors={colors}
              />
            )}
          </>
        )}
      </Svg>
    );
  };

  return (
    <View style={styles.chart}>
      <View style={styles.head}>
        <View style={styles.legend}>
          <LegendItem
            color="accent"
            name="Solar"
            value={describe(active?.productionKw, peakSolar)}
            active={Boolean(active)}
          />
          {home.length > 0 && (
            <LegendItem
              color="warn"
              name="Home"
              value={describe(active?.consumptionKw, peakHome)}
              active={Boolean(active)}
            />
          )}
        </View>
        <Text color={active ? "text" : "muted"} size={12} weight={active ? "500" : "400"}>
          {active ? formatClock(active.ms) : "Today"}
        </Text>
      </View>
      <ScrubSurface
        label={`Solar production peaking at ${formatKw(peakSolar)}${
          home.length > 0 ? `, home usage peaking at ${formatKw(peakHome)}` : ""
        }`}
        selected={selected}
        pick={(ratio) => nearestPoint(points, ratio)?.at ?? null}
        onSelect={setSelected}
      >
        {draw}
      </ScrubSurface>
      <View style={[styles.axis, { borderColor: colors.border }]}>
        <Text color="muted" size={11}>
          {formatClock(start)}
        </Text>
        {end > start && (
          <Text color="muted" size={11}>
            {formatClock(end)}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { gap: 6 },
  head: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 2, flexShrink: 1 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  swatch: { width: 10, height: 3, borderRadius: 2 },
  axis: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    paddingTop: 4,
  },
});
