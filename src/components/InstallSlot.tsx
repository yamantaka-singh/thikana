import { type ComponentType, useEffect, useState } from "react";
import { afterPageLoad } from "@/components/RoomList";

/**
 * Where the install invite goes. Only this stays in the entry chunk: the invite and its
 * rules (src/components/InstallInvite.tsx) are fetched after the page has loaded, like
 * Motion's features, so they never compete with the first room list.
 */
export function InstallSlot() {
  const [Invite, setInvite] = useState<ComponentType | null>(null);
  useEffect(() => {
    let mounted = true;
    const cancel = afterPageLoad(() => {
      import("./InstallInvite").then(
        (mod) => {
          if (mounted) setInvite(() => mod.InstallInvite);
        },
        () => {
          // The chunk did not arrive (offline before the worker cached it): the invite is
          // optional, so the screen simply goes without it.
        },
      );
    });
    return () => {
      mounted = false;
      cancel();
    };
  }, []);
  return Invite ? <Invite /> : null;
}
