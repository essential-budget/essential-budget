import { imageValidatorUrl } from "./image-validator-url.js";
import { installPortableRecoveryWorker } from "./portable-recovery.worker.js";

installPortableRecoveryWorker(imageValidatorUrl);
