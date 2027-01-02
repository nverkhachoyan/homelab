import type { ReactNode } from "react";
import { Modal } from "react-native";

export interface OverlayProps {
  /** For the back button, where there is one. */
  onClose(): void;
  children: ReactNode;
}

/** Puts its children over the whole app. */
export function Overlay({ onClose, children }: OverlayProps) {
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
    >
      {children}
    </Modal>
  );
}
