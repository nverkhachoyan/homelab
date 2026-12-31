import { asc, inArray, lte } from "drizzle-orm";
import type { HubDb } from "./client.js";
import type { PushPlatform } from "./push-token-store.js";
import { expoPushTickets } from "./schema.js";

export interface PendingPushTicket {
  ticketId: string;
  token: string;
  platform: PushPlatform;
  sentAt: Date;
  checkAfter: Date;
}

export interface PushTicketStore {
  saveTickets(tickets: readonly PendingPushTicket[]): Promise<void>;
  listDueTickets(now: Date, limit?: number): Promise<PendingPushTicket[]>;
  rescheduleTickets(ticketIds: readonly string[], checkAfter: Date): Promise<number>;
  deleteTickets(ticketIds: readonly string[]): Promise<number>;
  pruneExpired(cutoff: Date): Promise<number>;
}

export class PostgresPushTicketStore implements PushTicketStore {
  constructor(private readonly db: HubDb) {}

  async saveTickets(tickets: readonly PendingPushTicket[]): Promise<void> {
    if (tickets.length === 0) return;
    await this.db
      .insert(expoPushTickets)
      .values(
        tickets.map((ticket) => ({
          ticketId: ticket.ticketId,
          token: ticket.token,
          platform: ticket.platform,
          sentAt: ticket.sentAt,
          checkAfter: ticket.checkAfter,
        })),
      )
      .onConflictDoNothing({ target: expoPushTickets.ticketId });
  }

  async listDueTickets(now: Date, limit = 300): Promise<PendingPushTicket[]> {
    const rows = await this.db
      .select()
      .from(expoPushTickets)
      .where(lte(expoPushTickets.checkAfter, now))
      .orderBy(asc(expoPushTickets.checkAfter))
      .limit(limit);
    return rows.map((row) => ({
      ticketId: row.ticketId,
      token: row.token,
      platform: row.platform,
      sentAt: row.sentAt,
      checkAfter: row.checkAfter,
    }));
  }

  async rescheduleTickets(ticketIds: readonly string[], checkAfter: Date): Promise<number> {
    if (ticketIds.length === 0) return 0;
    const updated = await this.db
      .update(expoPushTickets)
      .set({ checkAfter })
      .where(inArray(expoPushTickets.ticketId, [...ticketIds]))
      .returning({ ticketId: expoPushTickets.ticketId });
    return updated.length;
  }

  async deleteTickets(ticketIds: readonly string[]): Promise<number> {
    if (ticketIds.length === 0) return 0;
    const deleted = await this.db
      .delete(expoPushTickets)
      .where(inArray(expoPushTickets.ticketId, [...ticketIds]))
      .returning({ ticketId: expoPushTickets.ticketId });
    return deleted.length;
  }

  async pruneExpired(cutoff: Date): Promise<number> {
    const deleted = await this.db
      .delete(expoPushTickets)
      .where(lte(expoPushTickets.sentAt, cutoff))
      .returning({ ticketId: expoPushTickets.ticketId });
    return deleted.length;
  }
}
