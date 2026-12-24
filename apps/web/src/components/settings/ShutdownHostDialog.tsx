import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";

import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Confirms, then powers off the machine `environmentId` runs on. */
export function ShutdownHostDialog({
  environmentId,
  label,
  open,
  onOpenChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const shutdown = useAtomCommand(serverEnvironment.shutdownHost, {
    label: "shut down environment machine",
  });
  const confirm = async () => {
    onOpenChange(false);
    const result = await shutdown({ environmentId, input: {} });
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: gt`Shutting down ${{ label }}` });
    } else if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not shut down ${{ label }}`,
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>
              Shut Down <Var>{label}</Var>?
            </T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              The whole machine powers off. Running agents stop, and unsaved work in other apps on
              it is lost.
            </T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button variant="destructive" onClick={() => void confirm()}>
            <T>Shut Down</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
