import type { ReactNode } from "react";
import type { MenuProps } from "antd";
import { methodColor, requestMark } from "@plugins/api/ui/method";
import { siblingFolderIds, siblingRequestIds } from "@plugins/api/ui/model";
import type { Collection, FolderNode, RequestNode, RequestProtocol } from "@plugins/api/ui/types";

export default function CollectionPane({
  collections,
  activeId,
  liveMethods,
  filter,
  onFilter,
  onOpenRequest,
  onNewCollection,
  onImport,
  onImportCurl,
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
  onCopyCurl,
  onDeleteRequest,
  onMoveCollection,
  onMoveFolder,
  onMoveRequest,
}: {
  collections: Collection[];
  activeId: number | null;
  liveMethods: Record<number, string>;
  filter: string;
  onFilter: (value: string) => void;
  onOpenRequest: (id: number) => void;
  onNewCollection: () => void;
  onImport: () => void;
  onImportCurl: () => void;
  onNewFolder: (collectionId: number, parentId: number | null) => void;
  onNewRequest: (collectionId: number | null, folderId: number | null, protocol: RequestProtocol) => void;
  onRenameCollection: (collection: Collection) => void;
  onDeleteCollection: (id: number) => void;
  onExportCollection: (collection: Collection) => void;
  onVariables: (collection: Collection) => void;
  onRenameFolder: (collectionId: number, folder: FolderNode) => void;
  onDeleteFolder: (id: number) => void;
  onRenameRequest: (request: RequestNode) => void;
  onDuplicateRequest: (request: RequestNode) => void;
  onCopyCurl: (request: RequestNode) => void;
  onDeleteRequest: (id: number) => void;
  onMoveCollection: (id: number, direction: -1 | 1) => void;
  onMoveFolder: (collection: Collection, folder: FolderNode, direction: -1 | 1) => void;
  onMoveRequest: (collection: Collection, request: RequestNode, direction: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const needle = filter.trim().toLowerCase();
  return (
    <div className="flex h-full min-w-0 flex-col gap-3 overflow-hidden p-3" style={{ boxSizing:"border-box",background:token.colorFillQuaternary,borderInlineEnd: `1px solid ${token.colorBorderSecondary}` }}>
      <Flex gap={8}>
        <Input className="min-w-0 flex-1" allowClear aria-label={t("zdx.label.api.filter")} placeholder={t("zdx.placeholder.api.filter")} value={filter} onChange={(event) => onFilter(event.target.value)} />
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              {
                key: "request",
                label: t("zdx.label.api.newRequest"),
                children: protocolItems(t, (protocol) => onNewRequest(null, null, protocol)),
              },
              { key: "curl", label: t("zdx.label.api.importCurl"), onClick: onImportCurl },
              { type: "divider" },
              { key: "collection", label: t("zdx.label.api.newCollection"), onClick: onNewCollection },
            ],
          }}
        >
          <Button className="shrink-0" aria-label={t("zdx.label.api.new")} icon={<PlusOutlined />} />
        </Dropdown>
        <Tooltip title={t("zdx.label.api.import")}>
          <Button className="shrink-0" aria-label={t("zdx.label.api.import")} icon={<ImportOutlined />} onClick={onImport} />
        </Tooltip>
      </Flex>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
        {collections.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noCollections")} />}
        {collections.map((collection) => (
          <CollectionBlock
            key={collection.id}
            collection={collection}
            needle={needle}
            activeId={activeId}
            liveMethods={liveMethods}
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
            onCopyCurl={onCopyCurl}
            onDeleteRequest={onDeleteRequest}
            onMoveCollection={onMoveCollection}
            onMoveFolder={onMoveFolder}
            onMoveRequest={onMoveRequest}
          />
        ))}
      </div>
    </div>
  );
}

function CollectionBlock({
  collection,
  needle,
  activeId,
  liveMethods,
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
  onCopyCurl,
  onDeleteRequest,
  onMoveCollection,
  onMoveFolder,
  onMoveRequest,
}: {
  collection: Collection;
  needle: string;
  activeId: number | null;
  liveMethods: Record<number, string>;
  onOpenRequest: (id: number) => void;
  onNewFolder: (collectionId: number, parentId: number | null) => void;
  onNewRequest: (collectionId: number | null, folderId: number | null, protocol: RequestProtocol) => void;
  onRenameCollection: (collection: Collection) => void;
  onDeleteCollection: (id: number) => void;
  onExportCollection: (collection: Collection) => void;
  onVariables: (collection: Collection) => void;
  onRenameFolder: (collectionId: number, folder: FolderNode) => void;
  onDeleteFolder: (id: number) => void;
  onRenameRequest: (request: RequestNode) => void;
  onDuplicateRequest: (request: RequestNode) => void;
  onCopyCurl: (request: RequestNode) => void;
  onDeleteRequest: (id: number) => void;
  onMoveCollection: (id: number, direction: -1 | 1) => void;
  onMoveFolder: (collection: Collection, folder: FolderNode, direction: -1 | 1) => void;
  onMoveRequest: (collection: Collection, request: RequestNode, direction: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const items = [
    { key: "new", label: t("zdx.label.api.new"), children: protocolItems(t, (protocol) => onNewRequest(collection.id, null, protocol)) },
    { key: "folder", label: t("zdx.label.api.newFolder"), onClick: () => onNewFolder(collection.id, null) },
    { key: "vars", label: t("zdx.label.api.variables"), onClick: () => onVariables(collection) },
    { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameCollection(collection) },
    { key: "export", label: t("zdx.label.api.export"), onClick: () => onExportCollection(collection) },
    { key: "up", label: t("zdx.label.api.moveUp"), onClick: () => onMoveCollection(collection.id, -1) },
    { key: "down", label: t("zdx.label.api.moveDown"), onClick: () => onMoveCollection(collection.id, 1) },
    { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteCollection(collection.id) },
  ];
  return (
    <div className="flex flex-col gap-1">
      <RequestGroup name={collection.name} items={items} needle={needle} root>
        <FolderBranch
          collection={collection}
          parentId={null}
          depth={0}
          needle={needle}
          activeId={activeId}
          liveMethods={liveMethods}
          tokenColor={token.colorFillQuaternary}
          onOpenRequest={onOpenRequest}
          onNewFolder={onNewFolder}
          onNewRequest={onNewRequest}
          onRenameFolder={onRenameFolder}
          onDeleteFolder={onDeleteFolder}
          onRenameRequest={onRenameRequest}
          onDuplicateRequest={onDuplicateRequest}
          onCopyCurl={onCopyCurl}
          onDeleteRequest={onDeleteRequest}
          onMoveFolder={onMoveFolder}
          onMoveRequest={onMoveRequest}
        />
      </RequestGroup>
    </div>
  );
}

function RequestGroup({ name, items, needle, root, children }: {
  name: string;
  items: MenuProps["items"];
  needle: string;
  root?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const expanded = !collapsed || Boolean(needle);
  return (
    <>
      <Dropdown menu={{ items }} trigger={["contextMenu"]}>
        <Flex align="center" gap={4} className="group" onContextMenu={(event) => event.preventDefault()}>
          <button
            type="button"
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left text-inherit"
            aria-expanded={expanded}
            aria-disabled={Boolean(needle)}
            onClick={() => { if (!needle) setCollapsed(!collapsed); }}
          >
            <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
            {expanded ? <FolderOpenOutlined /> : <FolderOutlined />}
            <Typography.Text strong={root} className="min-w-0 flex-1" ellipsis>{name}</Typography.Text>
          </button>
          <Dropdown menu={{ items }} trigger={["click"]}>
            <Button aria-label={t("zdx.label.api.more")} className="shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" type="text" size="small" icon={<EllipsisOutlined />} />
          </Dropdown>
        </Flex>
      </Dropdown>
      <div hidden={!expanded}>{children}</div>
    </>
  );
}

function FolderBranch({
  collection,
  parentId,
  depth,
  needle,
  activeId,
  liveMethods,
  tokenColor,
  onOpenRequest,
  onNewFolder,
  onNewRequest,
  onRenameFolder,
  onDeleteFolder,
  onRenameRequest,
  onDuplicateRequest,
  onCopyCurl,
  onDeleteRequest,
  onMoveFolder,
  onMoveRequest,
}: {
  collection: Collection;
  parentId: number | null;
  depth: number;
  needle: string;
  activeId: number | null;
  liveMethods: Record<number, string>;
  tokenColor: string;
  onOpenRequest: (id: number) => void;
  onNewFolder: (collectionId: number, parentId: number | null) => void;
  onNewRequest: (collectionId: number, folderId: number | null, protocol: RequestProtocol) => void;
  onRenameFolder: (collectionId: number, folder: FolderNode) => void;
  onDeleteFolder: (id: number) => void;
  onRenameRequest: (request: RequestNode) => void;
  onDuplicateRequest: (request: RequestNode) => void;
  onCopyCurl: (request: RequestNode) => void;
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
      {folders.map((folder) => {
        const items = [
          { key: "new", label: t("zdx.label.api.new"), children: protocolItems(t, (protocol) => onNewRequest(collection.id, folder.id, protocol)) },
          { key: "folder", label: t("zdx.label.api.newFolder"), onClick: () => onNewFolder(collection.id, folder.id) },
          { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameFolder(collection.id, folder) },
          { key: "up", label: t("zdx.label.api.moveUp"), disabled: folderIds[0] === folder.id, onClick: () => onMoveFolder(collection, folder, -1) },
          { key: "down", label: t("zdx.label.api.moveDown"), disabled: folderIds[folderIds.length - 1] === folder.id, onClick: () => onMoveFolder(collection, folder, 1) },
          { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteFolder(folder.id) },
        ];
        return (
        <div key={folder.id} style={{ paddingLeft: depth < 4 ? 10 : 0 }}>
          <RequestGroup name={folder.name} items={items} needle={needle}>
            <FolderBranch
              collection={collection}
              parentId={folder.id}
              depth={depth + 1}
              needle={needle}
              activeId={activeId}
              liveMethods={liveMethods}
              tokenColor={tokenColor}
              onOpenRequest={onOpenRequest}
              onNewFolder={onNewFolder}
              onNewRequest={onNewRequest}
              onRenameFolder={onRenameFolder}
              onDeleteFolder={onDeleteFolder}
              onRenameRequest={onRenameRequest}
              onDuplicateRequest={onDuplicateRequest}
              onCopyCurl={onCopyCurl}
              onDeleteRequest={onDeleteRequest}
              onMoveFolder={onMoveFolder}
              onMoveRequest={onMoveRequest}
            />
          </RequestGroup>
        </div>
        );
      })}
      {requests.filter((request) => !needle || request.name.toLowerCase().includes(needle)).map((request) => {
        const items = [
          { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameRequest(request) },
          { key: "curl", label: t("zdx.label.api.copyCurl"), disabled: request.protocol === "grpc" || request.protocol === "websocket" || request.protocol === "socketio", onClick: () => onCopyCurl(request) },
          { key: "copy", label: t("zdx.label.api.duplicate"), onClick: () => onDuplicateRequest(request) },
          { key: "up", label: t("zdx.label.api.moveUp"), disabled: requestIds[0] === request.id, onClick: () => onMoveRequest(collection, request, -1) },
          { key: "down", label: t("zdx.label.api.moveDown"), disabled: requestIds[requestIds.length - 1] === request.id, onClick: () => onMoveRequest(collection, request, 1) },
          { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteRequest(request.id) },
        ];
        return (
        <Dropdown key={request.id} menu={{ items }} trigger={["contextMenu"]}>
          <Flex align="center" gap={4} className="group rounded-md" style={{ marginLeft: 10, background: request.id === activeId ? tokenColor : undefined }} onContextMenu={(event) => event.preventDefault()}>
            <Button type="text" size="small" block className="min-w-0 flex-1" style={{ justifyContent: "flex-start" }} onClick={() => onOpenRequest(request.id)}>
              <span className="flex w-full min-w-0 items-center gap-2">
                <RequestMethod request={request} live={liveMethods[request.id]} />
                <span className="min-w-0 flex-1 truncate text-left">{request.name}</span>
              </span>
            </Button>
            <Dropdown menu={{ items }} trigger={["click"]}>
              <Button aria-label={t("zdx.label.api.more")} className="shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" type="text" size="small" icon={<EllipsisOutlined />} />
            </Dropdown>
          </Flex>
        </Dropdown>
        );
      })}
      <CreateMenu collectionId={collection.id} folderId={parentId} onNewFolder={onNewFolder} onNewRequest={onNewRequest} />
    </>
  );
}

export function protocolItems(t: (key: string) => string, onCreate: (protocol: RequestProtocol) => void) {
  return [
    { key: "http", label: <ProtocolChoice color="#eb2f96" mark="HTTP" label={t("zdx.label.api.protocolHttp")} />, onClick: () => onCreate("http") },
    { key: "sse", label: <ProtocolChoice color="#1677ff" mark="SSE" label={t("zdx.label.api.protocolSse")} />, onClick: () => onCreate("sse") },
    { key: "websocket", label: <ProtocolChoice color="#faad14" mark="WS" label={t("zdx.label.api.protocolWebSocket")} />, onClick: () => onCreate("websocket") },
    { key: "socketio", label: <ProtocolChoice color="#52c41a" mark="IO" label={t("zdx.label.api.protocolSocketIo")} />, onClick: () => onCreate("socketio") },
    { key: "grpc", label: <ProtocolChoice color="#fa8c16" mark="gRPC" label={t("zdx.label.api.protocolGrpc")} />, onClick: () => onCreate("grpc") },
  ];
}

function CreateMenu({
  collectionId,
  folderId,
  onNewFolder,
  onNewRequest,
}: {
  collectionId: number;
  folderId: number | null;
  onNewFolder: (collectionId: number, parentId: number | null) => void;
  onNewRequest: (collectionId: number, folderId: number | null, protocol: RequestProtocol) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [open, setOpen] = useState(false);
  const choices = [
    { protocol: "http" as const, color: "#eb2f96", mark: "HTTP", label: t("zdx.label.api.protocolHttp") },
    { protocol: "sse" as const, color: "#1677ff", mark: "SSE", label: t("zdx.label.api.protocolSse") },
    { protocol: "websocket" as const, color: "#faad14", mark: "WS", label: t("zdx.label.api.protocolWebSocket") },
    { protocol: "socketio" as const, color: "#52c41a", mark: "IO", label: t("zdx.label.api.protocolSocketIo") },
    { protocol: "grpc" as const, color: "#fa8c16", mark: "gRPC", label: t("zdx.label.api.protocolGrpc") },
  ];
  return (
    <Popover
      open={open}
      trigger="click"
      placement="rightTop"
      arrow={false}
      onOpenChange={setOpen}
      content={
        <div className="flex flex-col gap-2" style={{ width: 360 }}>
          <Typography.Text type="secondary">{t("zdx.label.api.new")}</Typography.Text>
          <div className="grid grid-cols-2 gap-2">
            {choices.map((choice) => (
              <button
                key={choice.protocol}
                type="button"
                className="flex items-center gap-2 rounded-md px-3 py-2 text-left"
                style={{ border: `1px solid ${token.colorBorder}`, background: token.colorBgContainer }}
                onClick={() => {
                  setOpen(false);
                  onNewRequest(collectionId, folderId, choice.protocol);
                }}
              >
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded font-medium" style={{ background: choice.color, color: "#fff", fontSize: 10 }}>
                  {choice.mark}
                </span>
                <span className="min-w-0 flex-1 truncate">{choice.label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="flex items-center gap-2 rounded-md px-3 py-2 text-left"
            style={{ border: `1px solid ${token.colorBorder}`, background: token.colorBgContainer }}
            onClick={() => {
              setOpen(false);
              onNewFolder(collectionId, folderId);
            }}
          >
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded" style={{ background: "#722ed1", color: "#fff" }}>
              <FolderOutlined />
            </span>
            <span>{t("zdx.label.api.directory")}</span>
          </button>
        </div>
      }
    >
      <div style={{ marginLeft: 10 }}>
        <Button block type="dashed" icon={<PlusOutlined />}>{t("zdx.label.api.new")}</Button>
      </div>
    </Popover>
  );
}

function ProtocolChoice({ color, mark, label }: { color: string; mark: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex h-5 items-center justify-center rounded px-1 font-medium" style={{ background: color, color: "#fff", fontSize: 10, lineHeight: "20px" }}>
        {mark}
      </span>
      <span>{label}</span>
    </span>
  );
}

function RequestMethod({ request, live }: { request: RequestNode; live: string | undefined }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const mark = requestMark(request.protocol, request.method, live);
  const text = mark.text || t("zdx.label.api.protocolGrpc");
  return (
    <span className="inline-block shrink-0 truncate text-left" style={{ width: "4.5em", fontSize: 12, fontWeight: 600, color: mark.colored ? methodColor(mark.text) : token.colorTextSecondary }} title={text}>
      {text}
    </span>
  );
}
