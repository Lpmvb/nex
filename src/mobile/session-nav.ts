// Opening a tab or pane on the phone: select it on the server and show the
// terminal workspace.

import * as A from "../nex/actions";
import { currentSessionId } from "../nex/client";
import { mobileView } from "./ui";

export function openTab(sessionId: number, tabId: number, paneId?: number) {
  currentSessionId.set(sessionId);
  void A.selectTab(tabId);
  if (paneId != null) {
    void A.focusPane(paneId);
    void A.markSeen(paneId);
  }
  mobileView.set("workspace");
}
