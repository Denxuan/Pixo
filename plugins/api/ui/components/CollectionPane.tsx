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
  onHistory,
  onSpec,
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
  onScopeAuth,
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
  onHistory: () => void;
  onSpec: () => void;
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
  onScopeAuth: (collection: Collection, folderId: number | null) => void;
  onMoveFolder: (collection: Collection, folder: FolderNode, direction: -1 | 1) => void;
  onMoveRequest: (collection: Collection, request: RequestNode, direction: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const needle = filter.trim().toLowerCase();
  const visible = needle ? collections.flatMap(collection => {
    if (collection.name.toLowerCase().includes(needle)) return [collection];
    const requests = collection.requests.filter(request =>
      [request.name, request.method, request.protocol, liveMethods[request.id]].join(" ").toLowerCase().includes(needle));
    if (!requests.length) return [];
    const ids = new Set(requests.map(request=>request.folderId));
    for (const id of ids) {
      if (id) ids.add(collection.folders.find(folder=>folder.id===id)?.parentId ?? null);
    }
    return [{...collection, requests, folders:collection.folders.filter(folder=>ids.has(folder.id))}];
  }) : collections;
  return (
    <div className="flex h-full min-w-0 flex-col gap-3 overflow-hidden p-3" style={{ boxSizing:"border-box",background:token.colorFillQuaternary,borderInlineEnd: `1px solid ${token.colorBorderSecondary}` }}>
      <Flex gap={4} align="center">
        <Typography.Text strong className="flex-1">{t("zdx.label.api.collections")}</Typography.Text>
        <Tooltip title={t("zdx.label.api.history")}>
          <Button size="small" type="text" aria-label={t("zdx.label.api.history")} icon={<HistoryOutlined />} onClick={onHistory}/>
        </Tooltip>
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              {
                key: "request",
                label: t("zdx.label.api.newRequest"),
                children: protocolItems(t, (protocol) => onNewRequest(null, null, protocol)),
              },
              { key: "spec", label: t("zdx.label.api.spec"), onClick: onSpec },
              { key: "curl", label: t("zdx.label.api.importCurl"), onClick: onImportCurl },
              { type: "divider" },
              { key: "collection", label: t("zdx.label.api.newCollection"), onClick: onNewCollection },
            ],
          }}
        >
          <Button size="small" type="text" aria-label={t("zdx.label.api.new")} icon={<PlusOutlined />} />
        </Dropdown>
        <Dropdown trigger={["click"]} menu={{items:[
          {key:"collection", label:t("zdx.label.api.importPixo"), onClick:onImport},
          {key:"spec", label:t("zdx.label.api.spec"), onClick:onSpec},
          {key:"curl", label:t("zdx.label.api.importCurl"), onClick:onImportCurl},
        ]}}>
          <Button size="small" type="text" aria-label={t("zdx.label.api.import")} icon={<ImportOutlined />} />
        </Dropdown>
      </Flex>
      <Input variant="filled" prefix={<SearchOutlined style={{color:token.colorTextQuaternary}}/>} allowClear
        aria-label={t("zdx.label.api.filter")} placeholder={t("zdx.placeholder.api.filter")} value={filter} onChange={event=>onFilter(event.target.value)}/>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
        {!visible.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t(needle ? "zdx.text.api.noMatches" : "zdx.text.api.noCollections")}>
          {!needle && <Button size="small" icon={<PlusOutlined/>} onClick={onNewCollection}>{t("zdx.label.api.newCollection")}</Button>}
        </Empty>}
        {visible.map((collection) => (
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
            onScopeAuth={onScopeAuth}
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
  onScopeAuth,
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
  onScopeAuth: (collection: Collection, folderId: number | null) => void;
  onMoveFolder: (collection: Collection, folder: FolderNode, direction: -1 | 1) => void;
  onMoveRequest: (collection: Collection, request: RequestNode, direction: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const items = [
    { key: "new", label: t("zdx.label.api.new"), children: protocolItems(t, (protocol) => onNewRequest(collection.id, null, protocol)) },
    { key: "folder", label: t("zdx.label.api.newFolder"), onClick: () => onNewFolder(collection.id, null) },
    { key: "auth", label: t("zdx.label.api.scopeAuth"), onClick: () => onScopeAuth(collection, null) },
    { key: "vars", label: t("zdx.label.api.variables"), onClick: () => onVariables(collection) },
    { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameCollection(collection) },
    { key: "export", label: t("zdx.label.api.export"), onClick: () => onExportCollection(collection) },
    { key: "up", label: t("zdx.label.api.moveUp"), onClick: () => onMoveCollection(collection.id, -1) },
    { key: "down", label: t("zdx.label.api.moveDown"), onClick: () => onMoveCollection(collection.id, 1) },
    { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteCollection(collection.id) },
  ];
  return (
    <div className="flex flex-col gap-1">
      <RequestGroup name={collection.name} shared={!!collection.scopeAuth?.[0]} items={items} needle={needle} root>
        <FolderBranch
          collection={collection}
          parentId={null}
          depth={0}
          needle={needle}
          activeId={activeId}
          liveMethods={liveMethods}
          tokenColor={token.colorPrimaryBg}
          onOpenRequest={onOpenRequest}
          onNewFolder={onNewFolder}
          onNewRequest={onNewRequest}
          onRenameFolder={onRenameFolder}
          onDeleteFolder={onDeleteFolder}
          onRenameRequest={onRenameRequest}
          onDuplicateRequest={onDuplicateRequest}
          onCopyCurl={onCopyCurl}
          onDeleteRequest={onDeleteRequest}
          onScopeAuth={onScopeAuth}
          onMoveFolder={onMoveFolder}
          onMoveRequest={onMoveRequest}
        />
      </RequestGroup>
    </div>
  );
}

function RequestGroup({ name, items, needle, root, children, shared }: {
  shared: boolean;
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
          {shared && <Tooltip title={t("zdx.label.api.scopeAuth")}><KeyOutlined style={{fontSize:12,opacity:0.7}}/></Tooltip>}
          <Dropdown menu={{ items }} trigger={["click"]}>
            <Button aria-label={t("zdx.label.api.more")} className="shrink-0 opacity-60 group-hover:opacity-100 group-focus-within:opacity-100" type="text" size="small" icon={<EllipsisOutlined />} />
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
  onScopeAuth,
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
  onScopeAuth: (collection: Collection, folderId: number | null) => void;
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
          { key: "auth", label: t("zdx.label.api.scopeAuth"), onClick: () => onScopeAuth(collection, folder.id) },
          { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameFolder(collection.id, folder) },
          { key: "up", label: t("zdx.label.api.moveUp"), disabled: !!needle || folderIds[0] === folder.id, onClick: () => onMoveFolder(collection, folder, -1) },
          { key: "down", label: t("zdx.label.api.moveDown"), disabled: !!needle || folderIds[folderIds.length - 1] === folder.id, onClick: () => onMoveFolder(collection, folder, 1) },
          { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteFolder(folder.id) },
        ];
        return (
        <div key={folder.id} style={{ paddingLeft: depth < 4 ? 10 : 0 }}>
          <RequestGroup name={folder.name} shared={!!collection.scopeAuth?.[folder.id]} items={items} needle={needle}>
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
              onScopeAuth={onScopeAuth}
              onMoveFolder={onMoveFolder}
              onMoveRequest={onMoveRequest}
            />
          </RequestGroup>
        </div>
        );
      })}
      {requests.map((request) => {
        const items = [
          { key: "rename", label: t("zdx.label.api.rename"), onClick: () => onRenameRequest(request) },
          { key: "curl", label: t("zdx.label.api.copyCurl"), disabled: request.protocol === "grpc" || request.protocol === "websocket" || request.protocol === "socketio", onClick: () => onCopyCurl(request) },
          { key: "copy", label: t("zdx.label.api.duplicate"), onClick: () => onDuplicateRequest(request) },
          { key: "up", label: t("zdx.label.api.moveUp"), disabled: !!needle || requestIds[0] === request.id, onClick: () => onMoveRequest(collection, request, -1) },
          { key: "down", label: t("zdx.label.api.moveDown"), disabled: !!needle || requestIds[requestIds.length - 1] === request.id, onClick: () => onMoveRequest(collection, request, 1) },
          { key: "delete", danger: true, label: t("zdx.label.api.delete"), onClick: () => onDeleteRequest(request.id) },
        ];
        return (
        <Dropdown key={request.id} menu={{ items }} trigger={["contextMenu"]}>
          <Flex align="center" gap={4} className="group rounded-md" style={{ marginLeft: 10, background: request.id === activeId ? tokenColor : undefined }} onContextMenu={(event) => event.preventDefault()}>
            <Button type="text" size="small" block className="min-w-0 flex-1" title={request.name} style={{ justifyContent: "flex-start", height: 30 }} onClick={() => onOpenRequest(request.id)}>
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
      {!needle && !folders.length && !requests.length && <Button size="small" type="text" icon={<PlusOutlined />}
        onClick={()=>onNewRequest(collection.id,parentId,"http")}>{t("zdx.label.api.newRequest")}</Button>}
    </>
  );
}

export function protocolItems(t: (key: string) => string, onCreate: (protocol: RequestProtocol) => void) {
  return [
    { key: "http", label: <ProtocolChoice color="#21966d" mark="HTTP" label={t("zdx.label.api.protocolHttp")} />, onClick: () => onCreate("http") },
    { key: "sse", label: <ProtocolChoice color="#1677ff" mark="SSE" label={t("zdx.label.api.protocolSse")} />, onClick: () => onCreate("sse") },
    { key: "websocket", label: <ProtocolChoice color="#c78622" mark="WS" label={t("zdx.label.api.protocolWebSocket")} />, onClick: () => onCreate("websocket") },
    { key: "socketio", label: <ProtocolChoice color="#8964cc" mark="IO" label={t("zdx.label.api.protocolSocketIo")} />, onClick: () => onCreate("socketio") },
    { key: "grpc", label: <ProtocolChoice color="#c56337" mark="gRPC" label={t("zdx.label.api.protocolGrpc")} />, onClick: () => onCreate("grpc") },
  ];
}

function ProtocolChoice({ color, mark, label }: { color: string; mark: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex h-5 items-center justify-center rounded px-1 font-medium" style={{ background: color+"18", color, minWidth:42, fontSize: 11, fontFamily:"ui-monospace, monospace" }}>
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
    <span className="inline-block shrink-0 truncate text-left" style={{ width: "4.1em", fontFamily: "ui-monospace, monospace", fontSize: 11, fontWeight: 600, color: mark.colored ? methodColor(mark.text,token.colorText) : token.colorTextSecondary }} title={text}>
      {text}
    </span>
  );
}
