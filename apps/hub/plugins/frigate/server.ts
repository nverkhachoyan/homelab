import { definePlugin, z } from "../../server/sdk.js";
import { FrigateFeed } from "./activity.js";
import { FrigateClient } from "./client.js";
import { EVENTS_URL, PLUGIN_URL } from "./normalize.js";
import { addFrigateRoutes, TALK_ROUTE, WEBRTC_ROUTE } from "./routes.js";

export default definePlugin({
  settings: z
    .strictObject({
      topicPrefix: z.string().default("frigate"),
      doorbell: z
        .strictObject({
          camera: z.string(),
          label: z.string(),
          message: z.string().default("Someone is at the front door"),
        })
        .optional(),
      url: z.url({ protocol: /^https?$/ }).optional(),
      username: z.string().min(1).optional(),
      password: z.string().min(1).optional(),
      certificateName: z.string().min(1).optional(),
    })
    .refine(({ username, password }) => Boolean(username) === Boolean(password), {
      message: "username and password have to be set together",
    }),

  setup({
    settings: { url, username, password, certificateName, ...settings },
    events,
    mqtt,
    log,
    notify,
    pushToEligible,
    recordActivity,
  }) {
    const changed = () => events.emit("invalidate", { topic: "frigate" });
    /** Changes whenever there is a new event or snapshot. */
    const revision = () => {
      const { events: recent, snapshots } = feed.getActivity();
      return `${recent[0]?.id}/${recent[0]?.receivedAt}/${snapshots[0]?.version}`;
    };
    const feed: FrigateFeed = new FrigateFeed({
      ...settings,
      log,
      // The feed updates itself before the handler returns, so compare around it.
      mqtt: {
        subscribe: (filter, handler) =>
          mqtt.subscribe(filter, (message) => {
            const before = revision();
            handler(message);
            if (revision() !== before) changed();
          }),
      },
      // An event is marked as announced only after this has finished.
      notify: (request) => notify(request).finally(changed),
      pushToEligible,
      snapshotUrl: ({ id, camera, label }) =>
        url
          ? `${EVENTS_URL}/${encodeURIComponent(id)}/snapshot`
          : `${PLUGIN_URL}/snapshots/${encodeURIComponent(camera)}/${encodeURIComponent(label)}`,
      recordActivity,
    });

    const client = url
      ? new FrigateClient({ url, username, password, certificateName })
      : undefined;

    return {
      readOnlyPosts: [WEBRTC_ROUTE],
      viewerPosts: [TALK_ROUTE],
      announces: Boolean(settings.doorbell),
      phoneAlerts: [
        ...(settings.doorbell
          ? [{ id: "doorbell", title: "Doorbell", detail: "Someone rings" }]
          : []),
        { id: "people", title: "People on camera", detail: "A camera sees someone" },
      ],
      routes(app) {
        app.get("/activity", (c) => c.json(feed.getActivity()));
        app.get("/snapshots/:camera/:label", (c) => {
          const image = feed.getSnapshotImage(c.req.param("camera"), c.req.param("label"));
          if (!image) return c.json({ error: "snapshot not found" }, 404);
          return c.body(new Uint8Array(image), 200, {
            "Content-Type": "image/jpeg",
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
          });
        });
        addFrigateRoutes(app, { feed, client, doorbell: settings.doorbell?.camera });
      },
    };
  },
});
