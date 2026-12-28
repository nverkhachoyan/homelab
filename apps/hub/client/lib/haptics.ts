const none = () => {};

/** Only iPhones have a haptic language of their own, so other platforms stay quiet. */
export const haptics = { selection: none, tap: none, success: none, error: none };
