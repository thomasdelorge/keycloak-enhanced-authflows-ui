import { Label } from "@patternfly/react-core";

import { ENHANCED_AUTHFLOWS_UI_REVISION } from "../enhanced-authflows-ui-revision";

/** Visible build stamp for local debugging (theme override, not Keycloak server version). */
export function AuthFlowsUiDebugRevision() {
  return (
    <Label
      color="grey"
      isCompact
      title="https://github.com/thomasdelorge/keycloak-enhanced-authflows-ui"
    >
      enhanced-authflows v{ENHANCED_AUTHFLOWS_UI_REVISION}
    </Label>
  );
}
