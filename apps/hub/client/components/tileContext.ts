import { createContext } from "react";
import type { ViewStyle } from "react-native";
import type { SectionId } from "../sections";

export const TileSectionContext = createContext<SectionId>("overview");

/** Sizes the tile itself, so a tile that renders nothing leaves no hole in the grid. */
export const TileCellContext = createContext<ViewStyle | null>(null);
