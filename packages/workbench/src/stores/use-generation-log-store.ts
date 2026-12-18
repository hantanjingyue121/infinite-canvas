import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ModelCallFinished } from "@infinite-canvas/shared/model-calls";
import { appStateStorage } from "@workbench/services/storage/persist";

/** 生成日志：每次模型调用一条（视频提交与每次轮询分别记录），上游请求/响应已由追踪层打码与摘要。 */
const MAX_ENTRIES = 200;

type GenerationLogStore = {
    entries: ModelCallFinished[];
    record: (entry: ModelCallFinished) => void;
    clear: () => void;
};

export const useGenerationLogStore = create<GenerationLogStore>()(
    persist(
        (set) => ({
            entries: [],
            record: (entry) => set((state) => ({ entries: [entry, ...state.entries].slice(0, MAX_ENTRIES) })),
            clear: () => set({ entries: [] }),
        }),
        {
            name: "generation-log",
            storage: createJSONStorage<Pick<GenerationLogStore, "entries">>(() => appStateStorage),
            partialize: (state) => ({ entries: state.entries }),
        },
    ),
);
