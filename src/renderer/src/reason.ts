/** Why a call to the main process failed, without the words Electron puts before it. */
export const reasonOf = (error: unknown): string => String((error as Error).message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
