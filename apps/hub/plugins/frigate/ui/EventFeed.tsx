import { Clapperboard } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { Button, Card, CardSkeleton, ChipGroup, type ChipOption, Text } from "../../../client/sdk";
import { type FeedEvent, personName } from "./events";
import {
  type Day,
  dayLabel,
  type EventKind,
  filterEvents,
  type HistoryFilter,
  type KnownKind,
  knownPeople,
  presentKinds,
} from "./history";
import { MomentRow } from "./MomentRow";
import { groupMoments, type Moment } from "./moments";

const PAGE = 12;
const KIND_LABELS: Record<KnownKind, string> = {
  person: "People",
  doorbell: "Doorbell",
  car: "Cars",
  animal: "Animals",
};

/** Kinds and names share one row of chips, as only one of them is ever chosen. */
const toChip = ({ kind, person }: HistoryFilter) => (person ? `who:${person}` : kind);
const fromChip = (chip: string): HistoryFilter =>
  chip.startsWith("who:")
    ? { kind: "person", person: chip.slice("who:".length) }
    : { kind: chip as EventKind, person: null };

function listFilters(events: FeedEvent[], chosen: HistoryFilter): ChipOption<string>[] {
  const kinds = presentKinds(events);
  const people = knownPeople(events);
  // The chosen filter stays on offer on days that have nothing for it.
  if (chosen.person && !people.includes(chosen.person)) people.push(chosen.person);
  else if (chosen.kind !== "all" && !kinds.includes(chosen.kind)) kinds.push(chosen.kind);
  return [
    { value: "all", label: "All" },
    ...kinds.map((kind) => ({ value: kind, label: KIND_LABELS[kind] })),
    ...people.map((name) => ({ value: `who:${name}`, label: personName(name) })),
  ];
}

interface EventFeedProps {
  /** Null while loading. */
  events: FeedEvent[] | null;
  error: string | null;
  /** Null where only the newest events are known. */
  day: Day | null;
  filter: HistoryFilter;
  /** The moment on screen. */
  playing: string | null;
  onFilter(filter: HistoryFilter): void;
  onOpen(moment: Moment, shown: Moment[]): void;
  /** Goes to the day before, if that has video. */
  onOlder?(): void;
}

export function EventFeed({
  events,
  error,
  day,
  filter,
  playing,
  onFilter,
  onOpen,
  onOlder,
}: EventFeedProps) {
  const [limit, setLimit] = useState(PAGE);
  const moments = useMemo(() => groupMoments(filterEvents(events ?? [], filter)), [events, filter]);
  const filters = listFilters(events ?? [], filter);

  // biome-ignore lint/correctness/useExhaustiveDependencies: every day starts with a short list
  useEffect(() => setLimit(PAGE), [day?.key]);

  return (
    <Card
      icon={Clapperboard}
      title={day ? `What happened ${dayPhrase(day)}` : "What happened"}
      error={error}
    >
      {filters.length > 2 && (
        <ChipGroup
          label="Show only"
          options={filters}
          value={toChip(filter)}
          onChange={(chip) => {
            onFilter(fromChip(chip));
            setLimit(PAGE);
          }}
        />
      )}
      {moments.length > 0 && (
        <View>
          {moments.slice(0, limit).map((moment) => (
            <MomentRow
              key={moment.id}
              moment={moment}
              playing={moment.id === playing}
              onOpen={() => onOpen(moment, moments)}
            />
          ))}
        </View>
      )}
      {moments.length > limit && (
        <Button onPress={() => setLimit(limit + 3 * PAGE)}>
          {`Show ${moments.length - limit} more`}
        </Button>
      )}
      {!events && !error && <CardSkeleton rows={4} />}
      {events && moments.length === 0 && (
        <Text color="muted" size={13.5}>
          {filter.kind !== "all"
            ? "Nothing like that on this day."
            : !day || day.ago === 0
              ? "Nothing has happened yet today."
              : "Nothing happened on this day."}
        </Text>
      )}
      {events?.length === 0 && onOlder && <Button onPress={onOlder}>See the day before</Button>}
    </Card>
  );
}

function dayPhrase(day: Day): string {
  const label = dayLabel(day);
  return day.ago <= 1 ? label.toLowerCase() : `on ${label}`;
}
