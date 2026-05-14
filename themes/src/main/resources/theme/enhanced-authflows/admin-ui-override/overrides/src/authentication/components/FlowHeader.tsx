/* Upstream : https://github.com/keycloak/keycloak/blob/main/js/apps/admin-ui/src/authentication/components/FlowHeader.tsx */

import { Th, Tr } from "@patternfly/react-table";
import { useTranslation } from "react-i18next";

import "./flow-header.css";

export const FlowHeader = ({
  showReparentColumn = false,
}: {
  showReparentColumn?: boolean;
}) => {
  const { t } = useTranslation();
  return (
    <Tr aria-labelledby="headerName" id="header">
      <Th className="keycloak__authentication__header-order">
        <span className="pf-v5-screen-reader">
          {t("flowDetails.orderColumn", { defaultValue: "Order" })}
        </span>
      </Th>
      <Th>{t("steps")}</Th>
      <Th>{t("requirement")}</Th>
      <Th screenReaderText={t("config")} />
      <Th screenReaderText={t("config")} />
      <Th screenReaderText={t("config")} />
      <Th screenReaderText={t("config")} />
      {showReparentColumn ? (
        <Th
          screenReaderText={t("flowDetails.reparentSubflowColumn", {
            defaultValue: "Changer le parent",
          })}
        />
      ) : null}
    </Tr>
  );
};
