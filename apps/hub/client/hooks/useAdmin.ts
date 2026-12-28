import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import type {
  AdminOverviewResponse,
  AdminUserSummary,
  MemberPermissions,
} from "../../server/types.js";
import { adminApi } from "../api";
import { useToast } from "../components/Toast";
import { errorMessage } from "../lib/format";

export function useAdminOverview() {
  const showToast = useToast();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saves = useRef(0);

  const load = useCallback(async () => {
    const savesBefore = saves.current;
    try {
      const next = await adminApi.getOverview();
      setOverview((prev) =>
        prev && saves.current !== savesBefore ? { ...next, permissions: prev.permissions } : next,
      );
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Failed to load admin settings"));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const savePermissions = async (next: MemberPermissions, message = "Permissions saved") => {
    if (!overview) return;
    const previous = overview.permissions;
    const apply = (permissions: MemberPermissions) =>
      setOverview((current) => current && { ...current, permissions });
    saves.current += 1;
    apply(next);
    setSaving(true);
    try {
      apply((await adminApi.updatePermissions(next)).permissions);
      showToast("ok", message);
    } catch (err) {
      apply(previous);
      showToast("err", errorMessage(err, "Could not save permissions"));
    } finally {
      setSaving(false);
    }
  };

  return { overview, error, saving, load, savePermissions };
}

export function useUserActions(onChanged: () => Promise<void>) {
  const showToast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);

  const change = async (id: string, action: () => Promise<string>, failureText: string) => {
    setBusyId(id);
    try {
      showToast("ok", await action());
      await onChanged();
    } catch (err) {
      showToast("err", errorMessage(err, failureText));
    } finally {
      setBusyId(null);
    }
  };

  const toggleDisabled = ({ id, name, disabledAt }: AdminUserSummary) =>
    change(
      id,
      async () => {
        await adminApi.setUserDisabled(id, !disabledAt);
        return disabledAt ? `Re-enabled ${name}` : `Disabled ${name}`;
      },
      "Could not update user",
    );

  const signOutDevices = ({ id, name }: AdminUserSummary) =>
    change(
      id,
      async () => {
        const { revoked } = await adminApi.revokeUserSessions(id);
        if (revoked === 0) return `${name} has no active sessions`;
        return `Signed out ${revoked} ${revoked === 1 ? "device" : "devices"} for ${name}`;
      },
      "Could not revoke sessions",
    );

  return { busyId, toggleDisabled, signOutDevices };
}
