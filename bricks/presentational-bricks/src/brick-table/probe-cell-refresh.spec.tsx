import "./";
import { createHistory } from "@next-core/brick-kit";
import { BrickTableElement } from "./";

createHistory();

const mockRenderLog: {
  renderNo: number;
  brickDataIds: WeakMap<object, number>;
  cells: { rowDataKey: string; dataId: number }[];
} = {
  renderNo: 0,
  brickDataIds: new WeakMap(),
  cells: [],
};

const mockNextId = (() => {
  let seq = 100;
  return (m: WeakMap<object, number>, o: object) => {
    let id = m.get(o);
    if (!id) {
      id = ++seq;
      m.set(o, id);
    }
    return id;
  };
})();

jest.mock("@next-core/brick-kit", () => {
  const actual = jest.requireActual("@next-core/brick-kit");
  const mockReact = jest.requireActual("react");
  return {
    ...actual,
    BrickAsComponent: (props: any) => {
      mockRenderLog.renderNo += 1;
      const rowDataKey = String(props?.data?.rowData?.key ?? "?");
      mockRenderLog.cells.push({
        rowDataKey,
        dataId: mockNextId(mockRenderLog.brickDataIds, props.data),
      });
      return mockReact.createElement("div", null, `cell:${rowDataKey}`);
    },
    EasyopsEmpty: () => null,
  };
});

const treeDataSource: any[] = [
  {
    key: "cluster-1",
    instanceId: "cluster-1",
    ip: "C04-CLUSTER",
    isCluster: true,
    children: [
      {
        key: "cluster-1.host-1",
        instanceId: "host-1",
        ip: "127.0.0.1",
      },
      {
        key: "cluster-1.host-2",
        instanceId: "host-2",
        ip: "172.30.5.21",
      },
    ],
  },
];

const ipColumn = {
  title: "IP",
  dataIndex: "ip",
  key: "ip",
  useBrick: {
    brick: "span",
    transform: {
      textContent: "<% DATA.cellData %>",
    },
  },
};

const operationColumn = {
  dataIndex: "operation",
  key: "operation",
  title: "操作",
  width: 144,
  useBrick: {
    brick: "span",
    if: "<% DATA.rowData.isCluster %>",
    transform: {
      dataSource: "<% DATA.rowData %>",
    },
    properties: {
      isMoreButton: true,
      "data-op": "<% DATA.rowData.instanceId %>",
    },
  },
};

describe("brick-table: useBrick cell should refresh on every re-render", () => {
  it("should refresh cached cell brickData on a plain re-render (no columns re-set)", async () => {
    const element = document.createElement(
      "presentational-bricks.brick-table"
    ) as BrickTableElement;

    element.rowKey = "key";
    element.dataSource = { list: treeDataSource } as any;
    element.columns = [ipColumn, operationColumn] as any;
    element.configProps = {
      pagination: false,
      rowSelection: { checkStrictly: false },
    } as any;
    element.defaultExpandAllRows = true;

    document.body.appendChild(element);
    await jest.runAllTimers();

    const initialClusterCellDataId = mockRenderLog.cells
      .filter((c) => c.rowDataKey === "cluster-1")
      .slice(-1)[0]?.dataId;
    expect(initialClusterCellDataId).toBeDefined();

    // simulate antd selection callbacks without re-setting the columns
    // property: the table re-renders, and cached cell brickData must be
    // rebuilt so CTX-bound useBrick content gets re-evaluated.
    const { onSelect, onChange } = (element as any).processConfigProps
      .rowSelection;
    const host = treeDataSource[0].children[0];
    onSelect(host, true, [host]);
    onChange([host.key], [host]);
    await jest.runAllTimers();

    const clusterRenders = mockRenderLog.cells.filter(
      (c) => c.rowDataKey === "cluster-1"
    );
    expect(clusterRenders.length).toBeGreaterThan(1);

    const lastDataId = clusterRenders.slice(-1)[0]?.dataId;
    expect(lastDataId).not.toBe(initialClusterCellDataId);

    document.body.removeChild(element);
    await jest.runAllTimers();
  });
});
