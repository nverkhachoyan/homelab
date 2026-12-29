import { Clapperboard } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import { Button, Card, CardSkeleton, ChipGroup, type ChipOption, Text } from "../../../client/sdk";
import { DayStrip } from "./DayStrip";
import { EventRow } from "./EventRow";
import type { FeedEvent } from "./events";
import {
  type Day,
  type EventKind,
  filterEvents,
  type HistoryFilter,
  type KnownKind,
  knownPeople,
  NO_FILTER,
  presentKinds,
} from "./history";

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
    ...people.map((name) => ({ value: `who:${name}`, label: name })),
    ...kinds.map((kind) => ({ value: kind, label: KIND_LABELS[kind] })),
  ];
}

interface EventFeedProps {
  /** Null while loading. */
  events: FeedEvent[] | null;
  error: string | null;
  /** Empty where only the newest events are known. */
  days: Day[];
  ago: number;
  onDay(ago: number): void;
  onOpen(event: FeedEvent, shown: FeedEvent[]): void;
}

export function EventFeed({ events, error, days, ago, onDay, onOpen }: EventFeedProps) {
  const [filter, setFilter] = useState(NO_FILTER);
  const [limit, setLimit] = useState(PAGE);
  const shown = filterEvents(events ?? [], filter);
  const filters = listFilters(events ?? [], filter);

  return (
    <Card
      icon={Clapperboard}
      title="Events"
      error={error}
      action={
        events &&
        events.length > 0 && (
          <Text color="muted" size={12.5}>
            {shown.length === 1 ? "1 event" : `${shown.length} events`}
          </Text>
        )
      }
    >
      {days.length > 0 && (
        <DayStrip
          days={days}
          value={ago}
          onChange={(next) => {
            onDay(next);
            setLimit(PAGE);
          }}
        />
      )}
      {filters.length > 2 && (
        <ChipGroup
          label="Filter events"
          options={filters}
          value={toChip(filter)}
          onChange={(chip) => {
            setFilter(fromChip(chip));
            setLimit(PAGE);
          }}
        />
      )}
      {shown.length > 0 && (
        <View>
          {shown.slice(0, limit).map((event) => (
            <EventRow key={event.id} event={event} onOpen={() => onOpen(event, shown)} />
          ))}
        </View>
      )}
      {shown.length > limit && (
        <Button onPress={() => setLimit(limit + 3 * PAGE)}>
          {`Show more (${shown.length - limit})`}
        </Button>
      )}
      {!events && !error && <CardSkeleton rows={4} />}
      {events && shown.length === 0 && (
        <Text color="muted" size={13}>
          {filter.kind !== "all"
            ? "Nothing like that on this day."
            : ago === 0
              ? "Nothing has happened yet today."
              : "Nothing happened on this day."}
        </Text>
      )}
    </Card>
  );
}
