import type { CommandContext, NodeRecord, Selection } from './types';

/**
 * 結合セルの実体と占有 slot を区別する。
 * Phân biệt ô gộp thực với slot chiếm chỗ.
 * @example const cell = grid.slots[0]?.[0];
 */
export interface GridCell {
  /** 物理 node を model 上で参照する。
   * Tham chiếu node vật lý trong model. */
  readonly path: readonly number[];
  /** slot から元のセル属性を読めるようにする。
   * Cho đọc thuộc tính ô gốc từ slot. */
  readonly record: NodeRecord;
  /** caption を除いた論理行の開始 index。
   * Chỉ số bắt đầu hàng logic không tính caption. */
  readonly row: number;
  /** 結合を考慮した論理列の開始 index。
   * Chỉ số bắt đầu cột logic có tính gộp. */
  readonly column: number;
  /** 占有する行数を正の整数で表す。
   * Biểu thị số hàng chiếm bằng số nguyên dương. */
  readonly rowspan: number;
  /** 占有する列数を正の整数で表す。
   * Biểu thị số cột chiếm bằng số nguyên dương. */
  readonly colspan: number
}
/**
 * 物理木から論理 grid を導き、結合セルを重複した node として扱わない。
 * Suy grid logic từ cây vật lý để không coi ô gộp là node trùng.
 * @example const grid = tableGrid(context, tablePath);
 */
export interface TableGrid {
  /** 選択が同じ表に属するか照合する。
   * Đối chiếu vùng chọn có thuộc cùng bảng. */
  readonly path: readonly number[];
  /** caption を除いた物理行と経路を保つ。
   * Giữ hàng vật lý và đường dẫn không gồm caption. */
  readonly rows: readonly {
    /** 行の物理経路を保持し、caption の index と区別する。
     * Giữ đường dẫn vật lý của hàng để phân biệt với chỉ số caption. */
    readonly path: readonly number[];
    /** 元の行属性を model から参照できるようにする。
     * Cho tham chiếu thuộc tính hàng gốc từ model. */
    readonly record: NodeRecord
  }[];
  /** セル実体を一度ずつ列挙する。
   * Liệt kê mỗi ô thực đúng một lần. */
  readonly cells: readonly GridCell[];
  /** 各占有位置から同じセル実体を参照する。
   * Tham chiếu cùng ô thực từ từng vị trí chiếm. */
  readonly slots: readonly (readonly GridCell[])[];
  /** 論理列数で境界を検証する。
   * Kiểm tra ranh giới bằng số cột logic. */
  readonly width: number;
  /** 論理行数で境界を検証する。
   * Kiểm tra ranh giới bằng số hàng logic. */
  readonly height: number
}
/**
 * 半開矩形で結合セルを丸ごと扱えるようにする。
 * Dùng hình chữ nhật nửa mở để xử lý trọn ô gộp.
 * @example const range = cellRange(grid, selection); if (range) { const rows = range.bottom - range.top; }
 */
export interface CellRange {
  /** 含まれる先頭行の index。
   * Chỉ số hàng đầu được bao gồm. */
  readonly top: number;
  /** 含まれる先頭列の index。
   * Chỉ số cột đầu được bao gồm. */
  readonly left: number;
  /** 含まれない終端行で走査境界を表す。
   * Biểu thị ranh giới duyệt bằng hàng cuối không bao gồm. */
  readonly bottom: number;
  /** 含まれない終端列で走査境界を表す。
   * Biểu thị ranh giới duyệt bằng cột cuối không bao gồm. */
  readonly right: number
}
const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((value, index) => b[index] === value);

/**
 * caption の物理 index と論理セル座標を区別し、結合を検証する。
 * Phân biệt chỉ số vật lý caption với tọa độ ô logic và kiểm tra gộp.
 * @param context - schema と model の読取窓口。既存 grid があれば再利用する。
 * Schema và cửa sổ đọc model; tái dùng grid hiện có nếu có.
 * @param path - 表 node の物理経路。
 * Đường dẫn vật lý node bảng.
 * @returns 論理 grid。表でない場合や不正な結合は例外となる。
 * Grid logic; node không phải bảng hoặc gộp sai gây exception.
 * @example const grid = tableGrid(context, tablePath); const width = grid.width;
 */
export function tableGrid(context: Pick<CommandContext, 'schema' | 'nodeAt' | 'childrenAt' | 'tableGrid'>, path: readonly number[]): TableGrid {
  if (context.tableGrid) return context.tableGrid(path);
  const table = context.nodeAt(path);
  if (context.schema.nodes[table.kind]?.role !== 'table') throw new Error('TABLE_REQUIRED');
  const rows = context.childrenAt(path).flatMap((record, index) => context.schema.nodes[record.kind]?.role === 'row' ? [{ path: [...path, index], get record() { return context.nodeAt([...path, index]); } }] : []);
  const cells: GridCell[] = [];
  const slots: GridCell[][] = rows.map(() => []);
  for (const [row, entry] of rows.entries()) {
    let column = 0;
    for (const [index, record] of context.childrenAt(entry.path).entries()) {
      while (slots[row]![column]) column++;
      const rule = context.schema.nodes[record.kind]!.html;
      const span = (mapping: string) => {
        const key = Object.entries(rule.attributes).find(([, value]) => value === mapping)?.[0];
        return key ? Number(record.attributes[key] ?? 1) : 1;
      };
      const rowspan = span('rowspan'), colspan = span('colspan');
      if (!Number.isInteger(rowspan) || !Number.isInteger(colspan) || rowspan < 1 || colspan < 1 || row + rowspan > rows.length || column + colspan > 1000) throw new Error('INVALID_TABLE');
      const cellPath = [...entry.path, index];
      const cell: GridCell = { path: cellPath, get record() { return context.nodeAt(cellPath); }, row, column, rowspan, colspan };
      cells.push(cell);
      for (let r = row; r < row + rowspan; r++) for (let c = column; c < column + colspan; c++) {
        if (slots[r]![c]) throw new Error('INVALID_TABLE');
        slots[r]![c] = cell;
      }
      column += colspan;
    }
  }
  const width = slots[0]?.length ?? 0;
  if (!width || slots.some(row => row.length !== width || Array.from({ length: width }, (_, column) => row[column]).some(cell => !cell))) throw new Error('INVALID_TABLE');
  return { path, rows, cells, slots, width, height: rows.length };
}

/**
 * 結合セルを途中で切らないよう、両端から矩形を閉包する。
 * Mở rộng hình chữ nhật từ hai đầu để không cắt ngang ô gộp.
 * @param grid - 選択対象の表の論理 grid。
 * Grid logic của bảng cần chọn.
 * @param selection - text または cells の選択。
 * Vùng chọn text hoặc cells.
 * @returns 結合を含めた半開矩形。表外や範囲外なら null。
 * Hình chữ nhật nửa mở bao gồm ô gộp; null nếu ngoài bảng hoặc ngoài phạm vi.
 * @example const range = cellRange(grid, selection); if (range) { const columns = range.right - range.left; }
 */
export function cellRange(grid: TableGrid, selection: Selection): CellRange | null {
  let top: number, left: number, bottom: number, right: number;
  if (selection.type === 'cells') {
    if (!same(grid.path, selection.table)) return null;
    top = Math.min(selection.anchor[0], selection.head[0]); bottom = Math.max(selection.anchor[0], selection.head[0]) + 1;
    left = Math.min(selection.anchor[1], selection.head[1]); right = Math.max(selection.anchor[1], selection.head[1]) + 1;
  } else {
    const cell = grid.cells.find(cell => cell.path.every((value, index) => selection.head.path[index] === value));
    if (!cell) return null;
    ({ row: top, column: left } = cell); bottom = top + cell.rowspan; right = left + cell.colspan;
  }
  if (top < 0 || left < 0 || bottom > grid.height || right > grid.width) return null;
  let changed = true;
  while (changed) {
    changed = false;
    for (let row = top; row < bottom; row++) for (let column = left; column < right; column++) {
      const cell = grid.slots[row]![column]!;
      const next = [Math.min(top, cell.row), Math.min(left, cell.column), Math.max(bottom, cell.row + cell.rowspan), Math.max(right, cell.column + cell.colspan)];
      if (next[0] !== top || next[1] !== left || next[2] !== bottom || next[3] !== right) { [top, left, bottom, right] = next as [number, number, number, number]; changed = true; }
    }
  }
  return { top, left, bottom, right };
}
