import {
  AsyncPagedSelect,
  ConfirmButton,
  defineView,
  type LoadedPage,
  PagedMultiSelect,
  TextDisplay,
  ActionRow,
  useState,
} from "disact";

/** 確認してから削除する */
export const DeleteItem = defineView("delete-item", () => {
  const [deleted, setDeleted] = useState(false);
  return (
    <>
      <TextDisplay>{deleted ? "削除しました" : "アイテム"}</TextDisplay>
      <ActionRow>
        <ConfirmButton
          disabled={deleted}
          confirmLabel="削除する"
          cancelLabel="キャンセル"
          onConfirm={() => setDeleted(true)}
        >
          削除
        </ConfirmButton>
      </ActionRow>
    </>
  );
});

const TAGS = Array.from({ length: 40 }, (_, i) => `tag-${i + 1}`);

/** ページをまたいで複数選ぶ */
export const TagPicker = defineView("tag-picker", () => {
  const [tags, setTags] = useState<string[]>([]);
  return (
    <>
      <TextDisplay>選択中: {tags.length === 0 ? "なし" : tags.join(", ")}</TextDisplay>
      <PagedMultiSelect
        items={TAGS}
        placeholder="タグ"
        getValue={(tag) => tag}
        getLabel={(tag) => tag}
        maxValues={5}
        value={tags}
        onChange={(values) => setTags([...values])}
      />
    </>
  );
});

/**
 * ページ単位で取得する API の代わり。1 ページ 10 件、全 3 ページ。
 */
const loadMembers = async (page: number): Promise<LoadedPage<{ id: string; name: string }>> => ({
  items: Array.from({ length: 10 }, (_, i) => ({
    id: `${page * 10 + i}`,
    name: `メンバー ${page * 10 + i + 1}`,
  })),
  hasNext: page < 2,
});

/** ページごとに選択肢を取得する */
export const MemberPicker = defineView("member-picker", () => {
  const [memberId, setMemberId] = useState<string | null>(null);
  return (
    <>
      <TextDisplay>選択中の ID: {memberId ?? "なし"}</TextDisplay>
      <AsyncPagedSelect
        loadPage={loadMembers}
        placeholder="メンバー"
        getValue={(member) => member.id}
        getLabel={(member) => member.name}
        value={memberId === null ? [] : [memberId]}
        onSelect={([member]) => setMemberId(member?.id ?? null)}
      />
    </>
  );
});
