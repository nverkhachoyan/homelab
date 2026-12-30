import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useTheme } from "../../../client/sdk";
import { type CurveFrame, curvePaths, toCurvePoints } from "../chart.js";
import type { SolarHistoryResponse } from "../types.js";

const HEIGHT = 54;

/** The shape of the day, as a decoration of the words above it. */
export function MiniCurve({ samples }: { samples: SolarHistoryResponse["samples"] }) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const points = useMemo(() => toCurvePoints(samples), [samples]);

  const solar = points.flatMap(({ ms, productionKw: kw }) => (kw === null ? [] : [{ ms, kw }]));
  const home = points.flatMap(({ ms, consumptionKw: kw }) => (kw === null ? [] : [{ ms, kw }]));
  const frame: CurveFrame = {
    width,
    height: HEIGHT,
    start: points[0]?.ms ?? 0,
    end: points.at(-1)?.ms ?? 0,
    maxKw: Math.max(0, ...solar.map(({ kw }) => kw), ...home.map(({ kw }) => kw)),
  };
  const solarPaths = curvePaths(solar, frame);
  const homePaths = curvePaths(home, frame);
  return (
    <View
      aria-hidden
      style={styles.curve}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
    >
      {width > 0 && (
        <Svg width={width} height={HEIGHT}>
          {solarPaths && <Path d={solarPaths.area} fill={colors.accentSoft} />}
          {solarPaths && (
            <Path
              d={solarPaths.line}
              fill="none"
              stroke={colors.accent}
              strokeWidth={2}
              strokeLinecap="round"
            />
          )}
          {homePaths && (
            <Path
              d={homePaths.line}
              fill="none"
              stroke={colors.warn}
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
          )}
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ curve: { height: HEIGHT } });
