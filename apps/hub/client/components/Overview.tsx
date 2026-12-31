import { type ComponentType, type ReactElement, useMemo } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import type { PluginStatus } from "../../server/types.js";
import { useHub } from "../hooks/useHub";
import { useLayout } from "../hooks/useLayout";
import { arrangeHome, type HomePlace, type HomeRow } from "../lib/home";
import { findPluginUi } from "../plugin";
import { separatorWidth, useTheme } from "../theme";
import { Boundary } from "./Boundary";
import { HomeCellContext, HomeSurface } from "./HomeCard";
import { LatestCard } from "./LatestCard";
import { Text } from "./Text";

type Pieces = Map<HomePlace, ComponentType>;

function collectPieces(plugins: PluginStatus[]): Pieces {
  const pieces: Pieces = new Map();
  for (const { id, error, showOnOverview } of plugins) {
    if (error || showOnOverview === false) continue;
    for (const [place, Piece] of Object.entries(findPluginUi(id)?.home ?? {})) {
      pieces.set(place as HomePlace, Piece);
    }
  }
  return pieces;
}

function renderPiece(pieces: Pieces, place: HomePlace) {
  const Piece = pieces.get(place);
  return (
    Piece && (
      <Boundary
        key={place}
        fallback={(message) => (
          <Text role="alert" color="err" size={12.5}>
            {message}
          </Text>
        )}
      >
        <Piece />
      </Boundary>
    )
  );
}

function Row({ row: { kind, places }, pieces }: { row: HomeRow; pieces: Pieces }) {
  const { gap } = useLayout();
  const { colors } = useTheme();
  const cell = useMemo<ViewStyle>(
    () => ({ width: "50%", minWidth: 0, flexGrow: 1, padding: gap / 2 }),
    [gap],
  );
  if (kind === "halves") {
    return (
      <HomeCellContext value={cell}>
        <View style={[styles.halves, { margin: -gap / 2 }]}>
          {places.map((place) => renderPiece(pieces, place))}
        </View>
      </HomeCellContext>
    );
  }
  if (kind === "wide") return places.map((place) => renderPiece(pieces, place));
  return (
    <HomeSurface>
      {places.map((place, index) => (
        <View key={place} style={index > 0 && [styles.divided, { borderColor: colors.border }]}>
          {renderPiece(pieces, place)}
        </View>
      ))}
    </HomeSurface>
  );
}

/** What matters at home right now, and what can be done about it. */
export function Overview() {
  const { plugins, capabilities } = useHub();
  const { isWide, gap } = useLayout();
  const pieces = collectPieces(plugins);
  const rows = arrangeHome(new Set(pieces.keys())).map((row) => (
    <Row key={row.id} row={row} pieces={pieces} />
  ));
  const latest: ReactElement[] =
    capabilities?.activity === false ? [] : [<LatestCard key="latest" />];

  if (rows.length + latest.length === 0) {
    return (
      <HomeSurface>
        <Text color="muted" size={13}>
          Nothing has been shared with you yet.
        </Text>
      </HomeSurface>
    );
  }
  if (!isWide || rows.length === 0) return [...rows, ...latest];
  const [first, ...others] = rows;
  return (
    <View style={[styles.columns, { gap }]}>
      <View style={[styles.column, { gap }]}>{[first, ...latest]}</View>
      {others.length > 0 && <View style={[styles.column, { gap }]}>{others}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  halves: { flexDirection: "row", flexWrap: "wrap" },
  divided: { marginTop: 4, paddingTop: 12, borderTopWidth: separatorWidth },
  columns: { flexDirection: "row", alignItems: "flex-start" },
  column: { flex: 1, minWidth: 0 },
});
