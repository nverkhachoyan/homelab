import {
  ImpactFeedbackStyle,
  impactAsync,
  NotificationFeedbackType,
  notificationAsync,
  selectionAsync,
} from "expo-haptics";

export const haptics = {
  selection: () => void selectionAsync(),
  tap: () => void impactAsync(ImpactFeedbackStyle.Light),
  success: () => void notificationAsync(NotificationFeedbackType.Success),
  error: () => void notificationAsync(NotificationFeedbackType.Error),
};
