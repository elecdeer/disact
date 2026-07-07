import {
  ActionRow,
  Button,
  Suspense,
  TextDisplay,
  useInteraction,
  useStoreState,
  type DisactStore,
} from "disact";
import type { APIMessageComponentInteraction } from "discord-api-types/v10";

const STORE_INCREMENT_CUSTOM_ID = "store_increment";

const StoreCounterInner = ({ store }: { store: DisactStore<number> }) => {
  const [count, setCount] = useStoreState(store);

  useInteraction<APIMessageComponentInteraction>(async (interaction) => {
    if (interaction.data.custom_id === STORE_INCREMENT_CUSTOM_ID) {
      await setCount((prev) => prev + 1);
    }
  });

  return (
    <>
      <TextDisplay>
        永続カウント: {`${count}`}（外部ストアに保存され、インタラクションをまたいで保持されます）
      </TextDisplay>
      <ActionRow>
        <Button customId={STORE_INCREMENT_CUSTOM_ID} style="secondary">
          永続カウント +1
        </Button>
      </ActionRow>
    </>
  );
};

/**
 * useStoreState のデモコンポーネント
 *
 * useStoreState は未ロード時に Promise を throw するため、Suspense で包む必要がある。
 */
export const StoreCounter = ({ store }: { store: DisactStore<number> }) => (
  <Suspense fallback={<TextDisplay>保存されたカウントを読み込み中...</TextDisplay>}>
    <StoreCounterInner store={store} />
  </Suspense>
);
