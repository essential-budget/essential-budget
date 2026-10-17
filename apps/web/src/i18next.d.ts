import "i18next";
import type { commonEn, errorsEn } from "@essential-budget/platform";
import type { settingsEn } from "@essential-budget/platform/settings-catalog";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    enableSelector: false;
    strictKeyChecks: true;
    returnNull: false;
    resources: {
      common: typeof commonEn;
      errors: typeof errorsEn;
      settings: typeof settingsEn;
    };
  }
}
