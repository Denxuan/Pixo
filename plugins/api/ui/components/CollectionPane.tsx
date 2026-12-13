import { siblingFolderIds, siblingRequestIds } from "@plugins/api/ui/model";
import type { Collection, FolderNode, HistoryItem, RequestNode } from "@plugins/api/ui/types";

export default function CollectionPane({
  collections,
  history,
  activeId,
  filter,
  tab,
  onFilter,
  onTab,
  onOpenRequest,
  onOpenHistory,
  onNewCollection,
  onImport,
  onNewFolder,
  onNewRequest,
  onRenameCollection,
  onDeleteCollection,
  onExportCollection,
  onVariables,
  onRenameFolder,
  onDeleteFolder,
  onRenameRequest,
  onDuplicateRequest,
  onDeleteRequest,
  onMoveCollection,
  onMoveFolder,
  onMoveRequest,
  onDeleteHistory,
  onClearHistory,
}: {
  collections: Collection[];
  history: HistoryItem[];
  activeId: number | null;
  filter: string;
  tab: "collections" | "history";
  onFilter: (value: string) => void;
  onTab: (tab: "collections" | "history") => void;
  onOpenRequest: (id: number) => void;
  onOpenHistory: (item: HistoryItem) => void;
  onNewCollection: () => void;
  onImport: () => void;
  onNewFolder: (collectionId: number, parentId: number | null) => void;
  onNewRequest: (collectionId: number, folderId: number | null) => void;
  onRenameCollection: (collection: Collection) => void;
  onDeleteCollection: (id: number) => void;
  onExportCollection: (collection: Collection) => void;
  onVariables: (collection: Collection) => void;
  onRenameFolder: (collectionId: number, folder: FolderNode) => void;
  onDeleteFolder: (id: number) => void;
  onRenameRequest: (request: RequestNode) => void;
  onDuplicateRequest: (request: RequestNode) => void;
  onDeleteRequest: (id: number) => void;
  onMoveCollection: (id: number, direction: -1 | 1) => void;
  onMoveFolder: (collection: Collection, folder: FolderNode, direction: -1 | 1) => void;
  onMoveRequest: (collection: Collection, request: RequestNode, direction: -1 | 1) => void;
  onDeleteHistory: (id: number) => void;
  onClearHistory: () => void;
}) {
  const { t } = useTranslation();
  const needle = filter.trim().toLowerCase();
  return (
    <div className="flex w-64 shrink-0 flex-col gap-2 overflow-hidden">
      <Segmented
        block
        value={tab}
        options={[
          { value: "collections", label: t("zdx.label.api.collections") },
          { value: "history", label: t("zdx.label.api.history") },
        ]}
        onChange={(value) => onTab(value === "history" ? "history" : "collections")}
      />
      {tab === "collections" ? (
        <>
          <Input aria-label={t("zdx.label.api.filter")} placeholder={t("zdx.placeholder.api.filter")} value={filter} onChange={(event) => onFilter(event.target.value)} />
          <Flex gap={8}>
            <Button icon={<PlusOutlined />} onClick={onNewCollection}>{t("zdx.label.api.newCollection")}</Button>
            <Button aria-label={t("zdx.label.api.import")} icon={<ImportOutlined />} onClick={onImport} />
          </Flex>
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
            {collections.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noCollections")} />}
            {collections.map((collection) => (
              <CollectionBlock
                key={collection.id}
                collection={collection}
                needle={needle}
                activeId={activeId}
                onOpenRequest={onOpenRequest}
                onNewFolder={onNewFolder}
                onNewRequest={onNewRequest}
                onRenameCollection={onRenameCollection}
                onDeleteCollection={onDeleteCollection}
                onExportCollection={onExportCollection}
                onVariables={onVariables}
                onRenameFolder={onRenameFolder}
                onDeleteFolder={onDeleteFolder}
                onRenameRequest={onRenameRequest}
                onDuplicateRequest={onDuplicateRequest}
                onDeleteRequest={onDeleteRequest}
                onMoveCollection={onMoveCollection}
                onMoveFolder={onMoveFolder}
                onMoveRequest={onMoveRequest}
              />
            ))}
          </div>
        </>
      ) : (
        <>
          <Button danger disabled={history.length === 0} onClick={onClearHistory}>{t("zdx.label.api.clearHistory")}</Button>
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-auto">
            {history.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noHistory")} />}
            {history.map((item) => (
              <Flex key={item.id} gap={4} align="center">
                <Button type="text" className="min-w-0 flex-1" onClick={() => onOpenHistory(item)}>
                  <span className="block truncate text-left">{item.title}</span>
                </Button>
                <Button aria-label={t("zdx.label.api.delete")} type="text" icon={<DeleteOutlined />} onClick={() => onDeleteHistory(item.id)} />
              </Flex>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function CollectionBlock({
  collection,
  needle,
  activeId,
  onOpenRequest,
  onNewFolder,
  onNewRequest,
  onRenameCollection,
  onDeleteCollection,
  onExportCollection,
  onVariables,
  onRenameFolder,
  onDeleteFolder,
  onRenameRequest,
  onDuplicateRequest,
  onDeleteRequest,
  onMoveCollection,
  onMoveFolder,
  onMoveRequest,
}: {
  collection: Collection;
  needle: string;
  activeId: number | null;
  onOpenRequest: (id: number) => void;
  onNewFolder: (collectionId: number, parentId: number | null) => void;
  onNewRequest: (collectionId: number, folderId: number | null) => void;
  onRenameCollection: (collection: Collection) => void;
  onDeleteCollection: (id: number) => void;
  onExportCollection: (collection: Collection) => void;
  onVariables: (collection: Collection) => void;
  onRenameFolder: (collectionId: number, folder: FolderNode) => void;
  onDeleteFolder: (id: number) => void;
  onRenameRequest: (request: RequestNode) => void;
  onDuplicateRequest: (request: RequestNode) => void;
  onDeleteRequest: (id: number) => void;
  onMoveCollection: (id: number, direction: -1 | 1) => void;
  onMoveFolder: (collection: Collection, folder: FolderNode, direction: -1 | 1) => void;
  onMoveRequest: (collection: Collection, request: RequestNode, direction: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  return (
    <div className="flex flex-col gap-1">
      <Flex align="center" gap={4}>
        <FolderOutlined />
        <Typography.Text className="min-w-0 flex-1" ellipsis>{collection.name}</Typography.Text>
        <Dropdown
          menu={{
            items: [
              { key: "request", label: t("zdx.label.api.newRequest"), onClick: () => onNewRequest(collection.id, null) },
              { key: "folder", label: t("zdx.label.api.newFolder"), onClick: () => onNewFolder(collection.id, null) },
              { key: "vars", label: t("zdx.label.api.variables"), onClick: () => onVariables(collection) },
              { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameCollection(collection) },
              { key: "export", label: t("zdx.label.api.export"), onClick: () => onExportCollection(collection) },
              { key: "up", label: t("zdx.label.api.moveUp"), onClick: () => onMoveCollection(collection.id, -1) },
              { key: "down", label: t("zdx.label.api.moveDown"), onClick: () => onMoveCollection(collection.id, 1) },
              { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteCollection(collection.id) },
            ],
          }}
        >
          <Button aria-label={t("zdx.label.api.more")} type="text" size="small" icon={<EllipsisOutlined />} />
        </Dropdown>
      </Flex>
      <FolderBranch
        collection={collection}
        parentId={null}
        depth={0}
        needle={needle}
        activeId={activeId}
        tokenColor={token.colorFillSecondary}
        onOpenRequest={onOpenRequest}
        onNewFolder={onNewFolder}
        onNewRequest={onNewRequest}
        onRenameFolder={onRenameFolder}
        onDeleteFolder={onDeleteFolder}
        onRenameRequest={onRenameRequest}
        onDuplicateRequest={onDuplicateRequest}
        onDeleteRequest={onDeleteRequest}
        onMoveFolder={onMoveFolder}
        onMoveRequest={onMoveRequest}
      />
    </div>
  );
}

function FolderBranch({
  collection,
  parentId,
  depth,
  needle,
  activeId,
  tokenColor,
  onOpenRequest,
  onNewFolder,
  onNewRequest,
  onRenameFolder,
  onDeleteFolder,
  onRenameRequest,
  onDuplicateRequest,
  onDeleteRequest,
  onMoveFolder,
  onMoveRequest,
}: {
  collection: Collection;
  parentId: number | null;
  depth: number;
  needle: string;
  activeId: number | null;
  tokenColor: string;
  onOpenRequest: (id: number) => void;
  onNewFolder: (collectionId: number, parentId: number | null) => void;
  onNewRequest: (collectionId: number, folderId: number | null) => void;
  onRenameFolder: (collectionId: number, folder: FolderNode) => void;
  onDeleteFolder: (id: number) => void;
  onRenameRequest: (request: RequestNode) => void;
  onDuplicateRequest: (request: RequestNode) => void;
  onDeleteRequest: (id: number) => void;
  onMoveFolder: (collection: Collection, folder: FolderNode, direction: -1 | 1) => void;
  onMoveRequest: (collection: Collection, request: RequestNode, direction: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const folders = collection.folders.filter((folder) => folder.parentId === parentId).slice().sort((left, right) => left.sort - right.sort || left.id - right.id);
  const requests = collection.requests.filter((request) => request.folderId === parentId).slice().sort((left, right) => left.sort - right.sort || left.id - right.id);
  const folderIds = siblingFolderIds(collection.folders, parentId);
  const requestIds = siblingRequestIds(collection.requests, parentId);
  return (
    <>
      {folders.map((folder) => (
        <div key={folder.id} style={{ paddingLeft: depth * 12 }}>
          <Flex align="center" gap={4}>
            <FolderOpenOutlined />
            <Typography.Text className="min-w-0 flex-1" ellipsis>{folder.name}</Typography.Text>
            <Dropdown
              menu={{
                items: [
                  { key: "request", label: t("zdx.label.api.newRequest"), onClick: () => onNewRequest(collection.id, folder.id) },
                  { key: "folder", label: t("zdx.label.api.newFolder"), onClick: () => onNewFolder(collection.id, folder.id) },
                  { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameFolder(collection.id, folder) },
                  { key: "up", label: t("zdx.label.api.moveUp"), disabled: folderIds[0] === folder.id, onClick: () => onMoveFolder(collection, folder, -1) },
                  { key: "down", label: t("zdx.label.api.moveDown"), disabled: folderIds[folderIds.length - 1] === folder.id, onClick: () => onMoveFolder(collection, folder, 1) },
                  { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteFolder(folder.id) },
                ],
              }}
            >
              <Button aria-label={t("zdx.label.api.more")} type="text" size="small" icon={<EllipsisOutlined />} />
            </Dropdown>
          </Flex>
          <FolderBranch
            collection={collection}
            parentId={folder.id}
            depth={depth + 1}
            needle={needle}
            activeId={activeId}
            tokenColor={tokenColor}
            onOpenRequest={onOpenRequest}
            onNewFolder={onNewFolder}
            onNewRequest={onNewRequest}
            onRenameFolder={onRenameFolder}
            onDeleteFolder={onDeleteFolder}
            onRenameRequest={onRenameRequest}
            onDuplicateRequest={onDuplicateRequest}
            onDeleteRequest={onDeleteRequest}
            onMoveFolder={onMoveFolder}
            onMoveRequest={onMoveRequest}
          />
        </div>
      ))}
      {requests.filter((request) => !needle || request.name.toLowerCase().includes(needle)).map((request) => (
        <Flex key={request.id} align="center" gap={4} style={{ paddingLeft: depth * 12, background: request.id === activeId ? tokenColor : undefined }}>
          <Button type="text" size="small" className="min-w-0 flex-1" onClick={() => onOpenRequest(request.id)}>
            <span className="block truncate text-left">{request.name}</span>
          </Button>
          <Dropdown
            menu={{
              items: [
                { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameRequest(request) },
                { key: "copy", label: t("zdx.label.api.duplicate"), onClick: () => onDuplicateRequest(request) },
                { key: "up", label: t("zdx.label.api.moveUp"), disabled: requestIds[0] === request.id, onClick: () => onMoveRequest(collection, request, -1) },
                { key: "down", label: t("zdx.label.api.moveDown"), disabled: requestIds[requestIds.length - 1] === request.id, onClick: () => onMoveRequest(collection, request, 1) },
                { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteRequest(request.id) },
              ],
            }}
          >
            <Button aria-label={t("zdx.label.api.more")} type="text" size="small" icon={<EllipsisOutlined />} />
          </Dropdown>
        </Flex>
      ))}
    </>
  );
}
