use std::rc::Rc;
use std::collections::BTreeSet;
use imbl::{GenericOrdMap, shared_ptr::RcK};
use crate::error::{EditorError, Result};
use crate::limits::Limits;
use crate::model::{Attributes, Mark, Node, attributes_bytes};
use crate::position::{Position, Selection};
use crate::policy::HtmlAttribute;
use crate::schema::{IdIndex, Role, Schema};
use crate::text::TextBuffer;

/// 操作種別を分け意図しない Undo の結合を防ぐ。例: `EditKind::Typing`。
/// Phân loại thao tác để ngăn gộp Undo ngoài ý muốn. Ví dụ: `EditKind::Typing`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EditKind {
    /// 連続した文字入力だけを同じ履歴群へ結合できるようにする。
    /// Cho phép chỉ gộp nhập chữ liên tiếp vào cùng nhóm lịch sử.
    Typing,
    /// 削除を入力と別の履歴群で扱う。
    /// Xử lý xóa bằng nhóm lịch sử riêng với nhập chữ.
    Delete,
    /// IME の確定を通常の連続入力へ混ぜない。
    /// Không trộn xác nhận IME vào nhập chữ liên tiếp thông thường.
    Composition,
    /// 貼り付けを一つの意図的な履歴境界として扱う。
    /// Xử lý dán như một ranh giới lịch sử có chủ ý.
    Paste,
    /// 取り込みを通常の入力結合から分離する。
    /// Tách nhập tài liệu khỏi gộp nhập chữ thông thường.
    Import,
    /// 明示コマンドを時間だけで入力群へ結合しない。
    /// Không gộp lệnh tường minh vào nhóm nhập chỉ dựa vào thời gian.
    Command,
}
/// 局所変更を表し全木の転送を不要にする。例: `Step::SetMarks { path: vec![0, 0], marks: vec![] }`。
/// Biểu diễn sửa cục bộ để không truyền toàn cây. Ví dụ: `Step::SetMarks { path: vec![0, 0], marks: vec![] }`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Step {
    /// UTF-16 範囲を文字列で置換し、ブラウザーと同じ座標を使う。
    /// Thay khoảng UTF-16 bằng chuỗi để dùng cùng tọa độ với trình duyệt.
    ReplaceText {
        /// この段の直前の木で Text 葉を識別し、前段の変更を反映する。
        /// Nhận diện lá Text trong cây ngay trước bước này để phản ánh thay đổi bước trước.
        path: Vec<u32>,
        /// 半開区間の開始を UTF-16 で指定し、scalar 境界を検証させる。
        /// Chỉ định đầu khoảng nửa mở bằng UTF-16 để kiểm tra biên scalar.
        from: u32,
        /// 半開区間の終端を UTF-16 で指定し、末尾の文字を含めない。
        /// Chỉ định cuối khoảng nửa mở bằng UTF-16 để không gồm chữ ở điểm cuối.
        to: u32,
        /// 挿入文字を生 HTML と区別し、文字内容として渡す。
        /// Truyền chữ chèn như nội dung văn bản, phân biệt với HTML thô.
        insert: String,
    },
    /// 共有 buffer を再利用し、Undo のための全文展開を避ける。
    /// Tái sử dụng buffer chia sẻ để tránh xuất toàn văn cho Undo.
    RestoreText {
        /// 再生する段の直前の木で Text 葉を識別する。
        /// Nhận diện lá Text trong cây ngay trước bước được phát lại.
        path: Vec<u32>,
        /// 置換する UTF-16 半開区間の開始を保持する。
        /// Giữ đầu khoảng UTF-16 nửa mở cần thay.
        from: u32,
        /// 置換する UTF-16 半開区間の終端を保持する。
        /// Giữ cuối khoảng UTF-16 nửa mở cần thay.
        to: u32,
        /// 不変の文字断片を共有し、削除内容の復元に使う。
        /// Chia sẻ đoạn chữ bất biến để khôi phục nội dung đã xóa.
        insert: TextBuffer,
    },
    /// 子列の一部分だけを置換し、木全体の交換を不要にする。
    /// Chỉ thay một phần dãy con để không cần thay toàn cây.
    ReplaceChildren {
        /// 葉ではなく子列を持つ親を識別し、空なら root を指定する。
        /// Nhận diện cha có dãy con thay vì lá, đường dẫn rỗng chỉ root.
        path: Vec<u32>,
        /// 子番号による半開区間の開始であり、文字位置と混同しない。
        /// Là đầu khoảng nửa mở theo chỉ số con, không nhầm với vị trí chữ.
        from: u32,
        /// 子番号による半開区間の終端であり、末尾の子を含めない。
        /// Là cuối khoảng nửa mở theo chỉ số con, không gồm con tại điểm cuối.
        to: u32,
        /// 検証可能な部分木を共有し、挿入順を明示する。
        /// Chia sẻ cây con có thể kiểm tra và chỉ rõ thứ tự chèn.
        insert: Vec<Rc<Node>>,
    },
    /// Mark 集合を丸ごと指定し、暗黙の追加削除順を持たせない。
    /// Chỉ định toàn bộ tập Mark để không có thứ tự thêm xóa ngầm.
    SetMarks {
        /// Mark を適用できる Text 葉を指定する。
        /// Chỉ định lá Text có thể áp Mark.
        path: Vec<u32>,
        /// 重複や未登録の Mark を Schema で検証する。
        /// Cho Schema kiểm tra Mark trùng hoặc chưa đăng ký.
        marks: Vec<Mark>,
    },
    /// 属性集合を丸ごと指定し、必須値も一括検証する。
    /// Chỉ định toàn bộ tập thuộc tính để kiểm cả giá trị bắt buộc cùng lúc.
    SetAttributes {
        /// 属性を変更する Node を識別し、空なら root を指定する。
        /// Nhận diện Node đổi thuộc tính, đường dẫn rỗng chỉ root.
        path: Vec<u32>,
        /// 既存値への差分ではなく、確定後の属性集合を渡す。
        /// Truyền tập thuộc tính sau khi chốt thay vì phần chênh với giá trị cũ.
        attributes: Attributes,
    },
}
/// revision を固定し古い経路での変更を拒む。例: `Transaction { revision: 0, steps: vec![], selection: None, kind: EditKind::Command, timestamp_ms: 0 }`。
/// Cố định revision để từ chối sửa bằng đường dẫn cũ. Ví dụ: `Transaction { revision: 0, steps: vec![], selection: None, kind: EditKind::Command, timestamp_ms: 0 }`.
#[derive(Clone, Debug)]
pub struct Transaction {
    /// 古いパスの誤適用を防ぐため、開始時の State revision を要求する。
    /// Yêu cầu revision State lúc bắt đầu để tránh áp nhầm đường dẫn cũ.
    pub revision: u64,
    /// 各段の直前の木に対して順に適用し、全段を一括で確定する。
    /// Áp lần lượt lên cây ngay trước mỗi bước và chốt nguyên khối mọi bước.
    pub steps: Vec<Step>,
    /// Some は全段適用後の座標、None は既存選択の変換を使う。
    /// Some dùng tọa độ sau mọi bước, None dùng phép đổi vùng chọn hiện có.
    pub selection: Option<Selection>,
    /// 履歴の結合を操作意図で制限し、時刻だけに頼らない。
    /// Giới hạn gộp lịch sử theo ý định thao tác, không chỉ dựa vào thời gian.
    pub kind: EditKind,
    /// ホストのミリ秒時刻で履歴群を判定し、コア自身では時計を読まない。
    /// Dùng thời gian mili giây của host để xét nhóm lịch sử, lõi không tự đọc đồng hồ.
    pub timestamp_ms: u64,
}
/// 差分だけを公開し View が全木を要求しないようにする。例: `Delta::Selection`。
/// Chỉ công khai delta để View không cần toàn cây. Ví dụ: `Delta::Selection`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Delta {
    /// 変更した文字範囲だけを View へ渡す。
    /// Chỉ truyền khoảng chữ đã đổi tới View.
    Text {
        /// この段の適用前の Text 葉を識別する。
        /// Nhận diện lá Text trước khi áp bước này.
        path: Vec<u32>,
        /// 置換前の UTF-16 半開区間の開始を保持する。
        /// Giữ đầu khoảng UTF-16 nửa mở trước thay thế.
        from: u32,
        /// 置換前の UTF-16 半開区間の終端を保持する。
        /// Giữ cuối khoảng UTF-16 nửa mở trước thay thế.
        to: u32,
        /// 文字列を展開せずブラウザー座標を更新できるようにする。
        /// Cho phép cập nhật tọa độ trình duyệt mà không xuất chuỗi.
        inserted_utf16: u32,
        /// 挿入断片を共有し、View が全文を要求せずに済むようにする。
        /// Chia sẻ đoạn chèn để View không phải yêu cầu toàn văn.
        insert: TextBuffer,
    },
    /// 子列の局所変更だけを View へ渡す。
    /// Chỉ truyền thay đổi cục bộ của dãy con tới View.
    Children {
        /// この段の適用前の親を識別し、空なら root を指定する。
        /// Nhận diện cha trước bước này, đường dẫn rỗng chỉ root.
        path: Vec<u32>,
        /// 置換前の子番号による半開区間の開始を保持する。
        /// Giữ đầu khoảng nửa mở theo chỉ số con trước thay thế.
        from: u32,
        /// 置換前の子番号による半開区間の終端を保持する。
        /// Giữ cuối khoảng nửa mở theo chỉ số con trước thay thế.
        to: u32,
        /// 挿入した子数を文字数と区別して渡す。
        /// Truyền số con đã chèn riêng với số chữ.
        inserted: u32,
        /// 挿入部分木を共有し、親全体の再取得を不要にする。
        /// Chia sẻ cây con chèn để không cần lấy lại toàn bộ cha.
        fragment: Vec<Rc<Node>>,
    },
    /// Mark の最終集合を渡し、View 側の差分解釈を不要にする。
    /// Truyền tập Mark cuối cùng để View không cần diễn giải phần chênh.
    Marks {
        /// この段で Mark を更新した Text 葉を識別する。
        /// Nhận diện lá Text đã đổi Mark ở bước này.
        path: Vec<u32>,
        /// 検証後の集合を共有し、不要な複製を避ける。
        /// Chia sẻ tập sau kiểm tra để tránh sao chép thừa.
        marks: Rc<Vec<Mark>>,
    },
    /// 属性の最終集合を渡し、View 側で検証を重複させない。
    /// Truyền tập thuộc tính cuối cùng để không lặp kiểm tra phía View.
    Attributes {
        /// この段で属性を更新した Node を識別する。
        /// Nhận diện Node đã đổi thuộc tính ở bước này.
        path: Vec<u32>,
        /// 検証後の属性を共有し、直接変更を防ぐ。
        /// Chia sẻ thuộc tính sau kiểm tra để ngăn sửa trực tiếp.
        attributes: Rc<Attributes>,
    },
    /// 最終選択を State から取得させ、段ごとの中間選択を公開しない。
    /// Cho lấy vùng chọn cuối từ State, không công khai vùng chọn trung gian từng bước.
    Selection,
}
/// 一段の座標変換を保持し方向を維持する。例: `StepMap::Identity`。
/// Giữ phép đổi tọa độ một bước, bảo toàn chiều. Ví dụ: `StepMap::Identity`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StepMap {
    /// 属性や Mark の変更で座標が動かないことを明示する。
    /// Thể hiện rõ tọa độ không đổi khi sửa thuộc tính hoặc Mark.
    Identity,
    /// 同じ Text 葉の UTF-16 位置だけを変換する。
    /// Chỉ đổi vị trí UTF-16 trong cùng lá Text.
    Text {
        /// 対象外の葉の位置を変えないために葉を識別する。
        /// Nhận diện lá để không đổi vị trí trong lá khác.
        path: Vec<u32>,
        /// 置換前の UTF-16 半開区間の開始を示す。
        /// Chỉ đầu khoảng UTF-16 nửa mở trước thay thế.
        from: u32,
        /// 置換前の UTF-16 半開区間の終端を示す。
        /// Chỉ cuối khoảng UTF-16 nửa mở trước thay thế.
        to: u32,
        /// 新しい UTF-16 長で区間の内側を挿入末尾へ移す。
        /// Dùng độ dài UTF-16 mới để đưa vị trí trong khoảng tới cuối phần chèn.
        inserted: u32,
    },
    /// 子列の変更に合わせて子孫のパスを変換する。
    /// Đổi đường dẫn hậu duệ theo thay đổi dãy con.
    Children {
        /// 変更した子列の親を識別し、他の枝のパスを維持する。
        /// Nhận diện cha có dãy con đã đổi để giữ đường dẫn nhánh khác.
        path: Vec<u32>,
        /// 置換前の子番号による半開区間の開始を示す。
        /// Chỉ đầu khoảng nửa mở theo chỉ số con trước thay thế.
        from: u32,
        /// 置換前の子番号による半開区間の終端を示す。
        /// Chỉ cuối khoảng nửa mở theo chỉ số con trước thay thế.
        to: u32,
        /// 挿入後の子数で後続のパスを移動する。
        /// Dịch đường dẫn phía sau theo số con sau chèn.
        inserted: u32,
    },
}
/// 変換を順に合成し revision 間の位置を追う。例: `Mapping::default()`。
/// Hợp thành phép đổi theo thứ tự để theo vị trí giữa revision. Ví dụ: `Mapping::default()`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Mapping {
    /// 適用順を保持し、後の段が前の段の座標を受け取れるようにする。
    /// Giữ thứ tự áp dụng để bước sau nhận tọa độ từ bước trước.
    pub maps: Vec<StepMap>,
}
impl StepMap {
    /// position を受け変換結果を返し整数溢れを拒む。例: `StepMap::Identity.map_position(&position)`。
    /// Nhận position, trả tọa độ đã đổi và từ chối tràn số. Ví dụ: `StepMap::Identity.map_position(&position)`.
    /// 木を検証せず、対象区間の計算時に逆転区間を InvalidPosition、数値超過を Overflow として拒む。
    /// Không kiểm tra cây, khi tính khoảng đích từ chối khoảng đảo ngược bằng InvalidPosition, vượt số bằng Overflow.
    pub fn map_position(&self, position: &Position) -> Result<Position> {
        let mut result = position.clone();
        match self {
            Self::Identity => {},
            Self::Text { path, from, to, inserted } if path == &position.path => { result.offset = map_offset(position.offset, *from, *to, *inserted)?; },
            Self::Children { path, from, to, inserted } if position.path.starts_with(path) && position.path.len() > path.len() => {
                let index = position.path[path.len()];
                if index >= *from && index < *to {
                    result.path.truncate(path.len());
                    result.path.push(*from);
                    result.offset = 0;
                } else { result.path[path.len()] = map_offset(index, *from, *to, *inserted)?; }
            },
            _ => {},
        }
        Ok(result)
    }
    fn map_selection(&self, selection: &Selection) -> Result<Selection> {
        match selection {
            Selection::Text { anchor, head } => Ok(Selection::Text { anchor: self.map_position(anchor)?, head: self.map_position(head)? }),
            Selection::Cells { table, anchor, head } => {
                let mapped = self.map_position(&Position { path: table.clone(), offset: 0 })?;
                if let Self::Children { path, from, to, .. } = self
                    && table.starts_with(path)
                    && table.get(path.len()).is_some_and(|index| index >= from && index < to)
                {
                    return Ok(Selection::Text { anchor: mapped.clone(), head: mapped });
                }
                Ok(Selection::Cells { table: mapped.path, anchor: *anchor, head: *head })
            },
        }
    }
}
impl Mapping {
    /// position を受け全段の変換結果を返す。例: `Mapping::default().map_position(&position)`。
    /// Nhận position, trả kết quả qua mọi bước đổi. Ví dụ: `Mapping::default().map_position(&position)`.
    /// 変換済みの Position または各段のエラーを返し、文書上の妥当性は State に委ねる。
    /// Trả Position đã đổi hoặc lỗi từ từng bước, giao tính hợp lệ trong tài liệu cho State.
    pub fn map_position(&self, position: &Position) -> Result<Position> { self.maps.iter().try_fold(position.clone(), |value, map| map.map_position(&value)) }
    /// selection を受け両端の方向を保つ。例: `Mapping::default().map_selection(&selection)`。
    /// Nhận selection, giữ chiều hai đầu mút. Ví dụ: `Mapping::default().map_selection(&selection)`.
    /// 変換済み Selection または各段のエラーを返し、セル選択の表が削除されたら文字選択へ縮退する。
    /// Trả Selection đã đổi hoặc lỗi từng bước, chuyển sang vùng chữ nếu bảng của vùng ô bị xóa.
    pub fn map_selection(&self, selection: &Selection) -> Result<Selection> { self.maps.iter().try_fold(selection.clone(), |value, map| map.map_selection(&value)) }
}
fn map_offset(value: u32, from: u32, to: u32, inserted: u32) -> Result<u32> {
    if from > to { return Err(EditorError::InvalidPosition); }
    if value < from { Ok(value) } else if value <= to { from.checked_add(inserted).ok_or(EditorError::Overflow) } else { value.checked_sub(to - from).and_then(|value| value.checked_add(inserted)).ok_or(EditorError::Overflow) }
}
/// 逆操作と差分を返し全 State を履歴に保持しない。例: `state.apply(transaction)`。
/// Trả thao tác đảo và delta để lịch sử không giữ toàn State. Ví dụ: `state.apply(transaction)`.
#[derive(Clone, Debug)]
pub struct AppliedTransaction {
    /// 再生順に並んだ逆操作だけを保持し、元の State を保存しない。
    /// Chỉ giữ thao tác đảo đã xếp theo thứ tự phát lại, không lưu State gốc.
    pub inverse: Vec<Step>,
    /// 開始座標を確定後へ変換し、呼び出し側の追跡に使う。
    /// Đổi tọa độ ban đầu sang sau chốt để bên gọi theo dõi.
    pub mapping: Mapping,
    /// 各段の適用順で差分を公開し、View の局所更新に使う。
    /// Công khai delta theo thứ tự áp từng bước để View cập nhật cục bộ.
    pub deltas: Vec<Delta>,
    /// Undo が選択方向も復元できるよう開始選択を保持する。
    /// Giữ vùng chọn ban đầu để Undo khôi phục được cả hướng chọn.
    pub before_selection: Selection,
    /// Redo が確定後の選択を復元できるようにする。
    /// Cho Redo khôi phục vùng chọn sau chốt.
    pub after_selection: Selection,
    /// 逆操作 payload の計上値を返し、選択込みの履歴予算とは区別する。
    /// Trả lượng payload thao tác đảo được tính, phân biệt với ngân sách lịch sử gồm vùng chọn.
    pub inverse_bytes: u64,
}
type Grid = Vec<Vec<[u32; 2]>>;
type Grids = GenericOrdMap<Vec<u32>, Rc<Grid>, RcK>;
/// 候補を分離して失敗時の不変性を保証する。例: `State::new(root, selection, Schema::basic(), Limits::default())`。
/// Tách ứng viên để bảo đảm bất biến khi thất bại. Ví dụ: `State::new(root, selection, Schema::basic(), Limits::default())`.
#[derive(Clone, Debug)]
pub struct State { root: Rc<Node>, selection: Selection, revision: u64, schema: Schema, limits: Limits, read_only: bool, index: IdIndex, grids: Grids, dirty_grids: BTreeSet<Vec<u32>> }
impl State {
    /// root と selection と設定を受け検証済み State を返す。例: `State::new(root, selection, Schema::basic(), Limits::default())`。
    /// Nhận root, selection và cấu hình, trả State hợp lệ. Ví dụ: `State::new(root, selection, Schema::basic(), Limits::default())`.
    /// root と selection の検証に失敗すればエラーを返し、未検証の State を作らない。
    /// Trả lỗi nếu kiểm tra root hoặc selection thất bại để không tạo State chưa kiểm tra.
    pub fn new(root: Rc<Node>, selection: Selection, schema: Schema, limits: Limits) -> Result<Self> {
        if crate::interchange::snapshot::state_size(&root,&selection,0)?>limits.max_snapshot_bytes as u64 {return Err(EditorError::QuotaExceeded);}
        let index = schema.validate_root(&root, &limits)?;
        let root = crate::interchange::encoding::prepare_tree(&schema,&root)?;
        let mut grids = Grids::new();
        collect_grids(&root, &mut vec![], &schema, &limits, &mut grids)?;
        let state = Self { root, selection, revision: 0, schema, limits, read_only: false, index, grids, dirty_grids: BTreeSet::new() };
        state.validate_selection(&state.selection)?;
        state.validate_encoding_budget()?;
        Ok(state)
    }
    /// root を借用して構造共有を維持する。例: `state.root()`。
    /// Mượn root để giữ chia sẻ cấu trúc. Ví dụ: `state.root()`.
    pub fn root(&self) -> &Rc<Node> { &self.root }
    /// selection を借用し直接変更を防ぐ。例: `state.selection()`。
    /// Mượn selection để ngăn sửa trực tiếp. Ví dụ: `state.selection()`.
    pub fn selection(&self) -> &Selection { &self.selection }
    /// revision を返して Transaction を結び付ける。例: `state.revision()`。
    /// Trả revision để ràng buộc Transaction. Ví dụ: `state.revision()`.
    pub fn revision(&self) -> u64 { self.revision }
    /// self の検証済み Schema を借用で返し、出力に別の規則を作らない。例: `state.schema()`。
    /// Trả tham chiếu Schema hợp lệ của self để không tạo quy tắc xuất riêng. Ví dụ: `state.schema()`.
    pub fn schema(&self) -> &Schema { &self.schema }
    /// self のキャッシュと Selection/revision から正確な JSON バイト数またはエラーを返す。全文を走査しない。例: `state.snapshot_bytes()`。
    /// Trả số byte JSON chính xác hoặc lỗi từ bộ nhớ đệm và Selection/revision của self. Không duyệt toàn văn. Ví dụ: `state.snapshot_bytes()`.
    pub fn snapshot_bytes(&self) -> Result<u64> { crate::interchange::snapshot::state_size(&self.root,&self.selection,self.revision) }
    pub(crate) fn restore_revision(&mut self, revision:u64) -> Result<()> {
        if revision>9_007_199_254_740_991 {return Err(EditorError::Overflow);}
        let size=crate::interchange::snapshot::state_size(&self.root,&self.selection,revision)?;
        if size>self.limits.max_snapshot_bytes as u64 {return Err(EditorError::QuotaExceeded);}
        self.revision=revision;Ok(())
    }
    fn validate_encoding_budget(&self) -> Result<()> {
        if self.root.metrics().html_bytes>self.limits.max_input_bytes as u64 || self.snapshot_bytes()?>self.limits.max_snapshot_bytes as u64 {return Err(EditorError::QuotaExceeded);}Ok(())
    }
    /// limits を借用して履歴と同じ予算を使う。例: `state.limits()`。
    /// Mượn limits để dùng cùng ngân sách với lịch sử. Ví dụ: `state.limits()`.
    pub fn limits(&self) -> &Limits { &self.limits }
    /// 読み取り専用の値を設定して全変更に適用する。例: `state.set_read_only(true)`。
    /// Đặt trạng thái chỉ đọc áp dụng cho mọi sửa đổi. Ví dụ: `state.set_read_only(true)`.
    pub fn set_read_only(&mut self, value: bool) { self.read_only = value; }
    /// position の scalar 境界と atom の前後を検証する。例: `state.validate_position(&position)`。
    /// Kiểm biên scalar của position và trước sau atom. Ví dụ: `state.validate_position(&position)`.
    /// 成功時は ()、不正な path や境界なら InvalidPosition を返し、位置を暗黙に丸めない。
    /// Trả () khi thành công, InvalidPosition khi path hoặc biên sai, không ngầm làm tròn vị trí.
    pub fn validate_position(&self, position: &Position) -> Result<()> {
        let node = target(&self.root, &position.path)?;
        if let Some(text) = node.text_buffer() { text.scalar_index(position.offset)?; }
        else if !self.schema.node_spec(node.kind())?.atom || position.offset > 1 { return Err(EditorError::InvalidPosition); }
        Ok(())
    }
    /// selection の両端と表の有限座標を検証する。例: `state.validate_selection(state.selection())`。
    /// Kiểm hai đầu selection và tọa độ bảng hữu hạn. Ví dụ: `state.validate_selection(state.selection())`.
    /// 成功時は () を返し、失敗時はエラーとして選択を拒み、既存の選択は変更しない。
    /// Trả () khi thành công, từ chối vùng chọn bằng lỗi khi thất bại và không sửa vùng chọn hiện có.
    pub fn validate_selection(&self, selection: &Selection) -> Result<()> {
        match selection {
            Selection::Text { anchor, head } => { self.validate_position(anchor)?; self.validate_position(head)?; },
            Selection::Cells { table, anchor, head } => {
                let grid = self.grids.get(table).ok_or(EditorError::InvalidPosition)?;
                for coordinate in [anchor, head] { if grid.get(coordinate[0] as usize).and_then(|row| row.get(coordinate[1] as usize)).is_none() { return Err(EditorError::InvalidPosition); } }
                let top = anchor[0].min(head[0]) as usize;
                let bottom = anchor[0].max(head[0]) as usize;
                let left = anchor[1].min(head[1]) as usize;
                let right = anchor[1].max(head[1]) as usize;
                let table_node = target(&self.root, table)?;
                let caption_offset = usize::from(table_node.child(0).is_some_and(|child| self.schema.node_spec(child.kind()).is_ok_and(|spec| spec.role == Role::Caption)));
                let check = |row: usize, column: usize| -> Result<()> {
                    let origin = grid[row][column];
                    let physical_row = origin[0] as usize;
                    let origin_row = physical_row.checked_sub(caption_offset).ok_or(EditorError::InvalidNode)?;
                    let origin_column = grid[origin_row].iter().position(|cell| *cell == origin).ok_or(EditorError::InvalidNode)?;
                    let cell = table_node.child(physical_row).and_then(|row| row.child(origin[1] as usize)).ok_or(EditorError::InvalidNode)?;
                    let height = self.schema.html_span(cell, HtmlAttribute::Rowspan)?;
                    let width = self.schema.html_span(cell, HtmlAttribute::Colspan)?;
                    if origin_row < top || origin_column < left || origin_row + height > bottom + 1 || origin_column + width > right + 1 { return Err(EditorError::InvalidPosition); }
                    Ok(())
                };
                for row in top..=bottom { check(row, left)?; check(row, right)?; }
                for column in left..=right { check(top, column)?; check(bottom, column)?; }
            },
        }
        Ok(())
    }
    /// transaction を候補へ適用し成功時だけ全体を確定する。例: `state.apply(transaction)`。
    /// Áp transaction lên ứng viên và chỉ chốt toàn bộ khi thành công. Ví dụ: `state.apply(transaction)`.
    /// transaction の全段が成功すれば逆操作と差分を返す。失敗時は self を変えず、履歴は別途 History で所有する。
    /// Trả thao tác đảo và delta nếu mọi bước của transaction thành công. Khi lỗi giữ nguyên self, lịch sử do History sở hữu riêng.
    pub fn apply(&mut self, transaction: Transaction) -> Result<AppliedTransaction> { self.apply_internal(transaction, false) }
    pub(crate) fn apply_history(&mut self, transaction: Transaction) -> Result<AppliedTransaction> { self.apply_internal(transaction, true) }
    fn apply_internal(&mut self, transaction: Transaction, history_replay: bool) -> Result<AppliedTransaction> {
        if transaction.revision != self.revision { return Err(EditorError::StaleRevision); }
        if transaction.steps.len() > self.limits.max_steps as usize { return Err(EditorError::QuotaExceeded); }
        let payload = transaction.steps.iter().try_fold(0u64, |total, step| total.checked_add(step.payload_bytes()?).ok_or(EditorError::Overflow))?;
        if payload > self.limits.max_transaction_bytes { return Err(EditorError::QuotaExceeded); }
        if self.read_only && !transaction.steps.is_empty() { return Err(EditorError::ReadOnly); }
        let revision = self.revision.checked_add(1).filter(|value| *value <= 9_007_199_254_740_991).ok_or(EditorError::Overflow)?;
        let mut candidate = self.clone();
        let before_selection = self.selection.clone();
        let mut inverse = Vec::with_capacity(transaction.steps.len());
        let mut mapping = Mapping::default();
        let mut deltas = Vec::with_capacity(transaction.steps.len() + 1);
        let mut index_changed = false;
        let mut structural = false;
        for step in transaction.steps {
            index_changed |= !matches!(&step, Step::ReplaceText { .. } | Step::RestoreText { .. });
            let (undo, map, delta, structure) = candidate.apply_step(step, history_replay)?;
            candidate.selection = map.map_selection(&candidate.selection)?;
            structural |= structure;
            inverse.push(undo);
            mapping.maps.push(map);
            deltas.push(delta);
        }
        if index_changed { Schema::validate_index(&candidate.index)?; }
        candidate.refresh_grids()?;
        if let Some(selection) = transaction.selection { candidate.selection = selection; }
        else if structural { candidate.selection = candidate.repair_selection(&candidate.selection)?; }
        candidate.validate_selection(&candidate.selection)?;
        if candidate.selection != before_selection { deltas.push(Delta::Selection); }
        inverse.reverse();
        let inverse_bytes = inverse.iter().try_fold(0u64, |total, step| total.checked_add(step.payload_bytes()?).ok_or(EditorError::Overflow))?;
        if !inverse.is_empty() && (self.limits.max_history_groups == 0 || inverse_bytes > self.limits.max_history_bytes || inverse_bytes > self.limits.max_transaction_bytes) { return Err(EditorError::QuotaExceeded); }
        candidate.revision = revision;
        candidate.validate_encoding_budget()?;
        let after_selection = candidate.selection.clone();
        *self = candidate;
        Ok(AppliedTransaction { inverse, mapping, deltas, before_selection, after_selection, inverse_bytes })
    }
    fn apply_step(&mut self, step: Step, history_replay: bool) -> Result<(Step, StepMap, Delta, bool)> {
        let path = step.path().to_vec();
        if !history_replay && !self.is_field_fill(&path,&step)? { self.ensure_editable(&path)?; }
        let old = target(&self.root, &path)?.clone();
        let (new, inverse, map, delta, structural) = match step {
            Step::ReplaceText { from, to, insert, .. } => {
                if insert.contains('\0') {return Err(EditorError::InvalidEncoding);}
                let insert = TextBuffer::from_text(&insert);
                let inserted = u32::try_from(insert.len_utf16()).map_err(|_| EditorError::QuotaExceeded)?;
                let (text, removed) = old.text_buffer().ok_or(EditorError::InvalidNode)?.replace_buffer(from, to, &insert)?;
                let new = old.with_text(text)?;
                let inverse = Step::RestoreText { path: path.clone(), from, to: from.checked_add(inserted).ok_or(EditorError::Overflow)?, insert: removed };
                (new, inverse, StepMap::Text { path: path.clone(), from, to, inserted }, Delta::Text { path: path.clone(), from, to, inserted_utf16: inserted, insert }, false)
            },
            Step::RestoreText { from, to, insert, .. } => {
                if insert.chunks().any(|chunk|chunk.contains('\0')) {return Err(EditorError::InvalidEncoding);}
                let inserted = u32::try_from(insert.len_utf16()).map_err(|_| EditorError::QuotaExceeded)?;
                let (text, removed) = old.text_buffer().ok_or(EditorError::InvalidNode)?.replace_buffer(from, to, &insert)?;
                (old.with_text(text)?, Step::RestoreText { path: path.clone(), from, to: from.checked_add(inserted).ok_or(EditorError::Overflow)?, insert: removed }, StepMap::Text { path: path.clone(), from, to, inserted }, Delta::Text { path: path.clone(), from, to, inserted_utf16: inserted, insert }, false)
            },
            Step::ReplaceChildren { from, to, insert, .. } => {
                if from > to || to as usize > old.children().len() || old.text_buffer().is_some() { return Err(EditorError::InvalidPosition); }
                let inserted = u32::try_from(insert.len()).map_err(|_| EditorError::QuotaExceeded)?;
                let mut children = old.child_vector().clone();
                let mut removed = Vec::with_capacity((to - from) as usize);
                for _ in from..to {
                    let child = children.remove(from as usize);
                    if !history_replay && child.metrics().protected_nodes != 0 { return Err(EditorError::ReadOnly); }
                    self.schema.index_change(&mut self.index, &child, false)?;
                    removed.push(child);
                }
                for (offset, child) in insert.iter().enumerate() {
                    self.schema.validate_subtree(child, &self.limits)?;
                    self.schema.index_change(&mut self.index, child, true)?;
                    let child=crate::interchange::encoding::prepare_tree(&self.schema,child)?;
                    children.insert(from as usize + offset, child);
                }
                (old.with_children(children)?, Step::ReplaceChildren { path: path.clone(), from, to: from.checked_add(inserted).ok_or(EditorError::Overflow)?, insert: removed }, StepMap::Children { path: path.clone(), from, to, inserted }, Delta::Children { path: path.clone(), from, to, inserted, fragment: insert }, true)
            },
            Step::SetMarks { marks, .. } => {
                if old.text_buffer().is_none() { return Err(EditorError::InvalidNode); }
                let new = old.with_marks(marks)?;
                self.schema.validate_local(&new)?;
                self.schema.index_change(&mut self.index, &old, false)?;
                self.schema.index_change(&mut self.index, &new, true)?;
                let marks = new.shared_marks();
                (new, Step::SetMarks { path: path.clone(), marks: old.marks().to_vec() }, StepMap::Identity, Delta::Marks { path: path.clone(), marks }, false)
            },
            Step::SetAttributes { attributes, .. } => {
                let new = old.with_attributes(attributes)?;
                self.schema.validate_local(&new)?;
                self.schema.index_change(&mut self.index, &old, false)?;
                self.schema.index_change(&mut self.index, &new, true)?;
                let attributes = new.shared_attributes();
                (new, Step::SetAttributes { path: path.clone(), attributes: old.attributes().clone() }, StepMap::Identity, Delta::Attributes { path: path.clone(), attributes }, true)
            },
        };
        if !matches!(&delta, Delta::Text { .. }) { self.schema.validate_local(&new)?; }
        let new=if matches!(&delta,Delta::Text {..}) {new} else {crate::interchange::encoding::prepare_local(&self.schema,new)?};
        self.root = Node::replace_path(&self.root, &path, new)?;
        if self.root.metrics().nodes > self.limits.max_nodes || self.root.metrics().depth > self.limits.max_depth { return Err(EditorError::QuotaExceeded); }
        if structural && !path.is_empty() { self.schema.validate_local(target(&self.root, &path[..path.len() - 1])?)?; }
        if matches!(&delta, Delta::Marks { .. }) && !path.is_empty() {
            let parent = target(&self.root, &path[..path.len() - 1])?;
            if self.schema.node_spec(parent.kind())?.text_only && !target(&self.root, &path)?.marks().is_empty() { return Err(EditorError::InvalidNode); }
        }
        if structural { self.update_grids(&path, &map)?; }
        Ok((inverse, map, delta, structural))
    }
    // 保護された親の内側でも既存フィールドの値だけを明示操作で更新する。
    // Chỉ cho thao tác tường minh đổi giá trị trường hiện có bên trong vùng cha được bảo vệ.
    fn is_field_fill(&self,path:&[u32],step:&Step)->Result<bool> {
        let Step::SetAttributes {attributes,..}=step else {return Ok(false);};
        let node=target(&self.root,path)?;
        let spec=self.schema.node_spec(node.kind())?;
        if !spec.atom || spec.html.attributes.get("key")!=Some(&HtmlAttribute::MergeKey) || spec.html.attributes.get("value")!=Some(&HtmlAttribute::MergeValue) || spec.html.attributes.get("fillable")!=Some(&HtmlAttribute::Fillable) || node.attributes().get("fillable")!=Some(&crate::model::AttributeValue::Bool(true)) || node.is_protected() {return Ok(false);}
        Ok(node.attributes().iter().filter(|(key,_)|key.as_str()!="value").eq(attributes.iter().filter(|(key,_)|key.as_str()!="value")))
    }
    fn ensure_editable(&self, path: &[u32]) -> Result<()> {
        for depth in 0..=path.len() { if target(&self.root, &path[..depth])?.is_protected() { return Err(EditorError::ReadOnly); } }
        Ok(())
    }
    fn update_grids(&mut self, path: &[u32], map: &StepMap) -> Result<()> {
        let mut grids = Grids::new();
        let mut dirty = BTreeSet::new();
        for key in &self.dirty_grids {
            dirty.insert(map.map_position(&Position { path: key.clone(), offset: 0 })?.path);
        }
        for (key, grid) in &self.grids {
            if !key.starts_with(path) {
                let mapped = map.map_position(&Position { path: key.clone(), offset: 0 })?;
                grids.insert(mapped.path, grid.clone());
            }
        }
        collect_table_paths(target(&self.root, path)?, &mut path.to_vec(), &self.schema, &mut dirty)?;
        for depth in 0..path.len() {
            let ancestor = target(&self.root, &path[..depth])?;
            if self.schema.node_spec(ancestor.kind())?.role == Role::Table { dirty.insert(path[..depth].to_vec()); }
        }
        self.grids = grids;
        self.dirty_grids = dirty;
        Ok(())
    }
    fn refresh_grids(&mut self) -> Result<()> {
        for path in &self.dirty_grids {
            if let Ok(node) = target(&self.root, path)
                && self.schema.node_spec(node.kind())?.role == Role::Table
            {
                self.grids.insert(path.clone(), Rc::new(self.schema.grid(node, &self.limits)?));
            }
        }
        self.dirty_grids.clear();
        Ok(())
    }
    fn repair_selection(&self, selection: &Selection) -> Result<Selection> {
        match selection {
            Selection::Text { anchor, head } => Ok(Selection::Text { anchor: self.nearest(anchor)?, head: self.nearest(head)? }),
            Selection::Cells { table, anchor, head } => {
                if let Some(grid) = self.grids.get(table) {
                    let clamp = |coordinate: &[u32; 2]| [coordinate[0].min(grid.len() as u32 - 1), coordinate[1].min(grid[0].len() as u32 - 1)];
                    Ok(Selection::Cells { table: table.clone(), anchor: clamp(anchor), head: clamp(head) })
                } else {
                    let position = self.nearest(&Position { path: table.clone(), offset: 0 })?;
                    Ok(Selection::Text { anchor: position.clone(), head: position })
                }
            },
        }
    }
    fn nearest(&self, position: &Position) -> Result<Position> {
        if self.validate_position(position).is_ok() { return Ok(position.clone()); }
        let mut node = self.root.as_ref();
        let mut path = vec![];
        for index in &position.path {
            if node.child_count() == 0 { break; }
            let index = (*index as usize).min(node.child_count() - 1);
            path.push(index as u32);
            node = node.child(index).ok_or(EditorError::InvalidPosition)?;
        }
        loop {
            if let Some(text) = node.text_buffer() {
                let mut offset = (text.len_utf16() as u32).min(position.offset);
                if text.scalar_index(offset).is_err() { offset = offset.saturating_sub(1); }
                return Ok(Position { path, offset });
            }
            if self.schema.node_spec(node.kind())?.atom { return Ok(Position { path, offset: position.offset.min(1) }); }
            let child = node.child(0).ok_or(EditorError::InvalidPosition)?;
            path.push(0);
            node = child;
        }
    }
}
fn target<'a>(root: &'a Rc<Node>, path: &[u32]) -> Result<&'a Rc<Node>> { if path.is_empty() { Ok(root) } else { root.at(path) } }
fn collect_grids(node: &Node, path: &mut Vec<u32>, schema: &Schema, limits: &Limits, grids: &mut Grids) -> Result<()> {
    if schema.node_spec(node.kind())?.role == Role::Table { grids.insert(path.clone(), Rc::new(schema.grid(node, limits)?)); }
    for (index, child) in node.children().enumerate() { path.push(index as u32); collect_grids(child, path, schema, limits, grids)?; path.pop(); }
    Ok(())
}
fn collect_table_paths(node: &Node, path: &mut Vec<u32>, schema: &Schema, tables: &mut BTreeSet<Vec<u32>>) -> Result<()> {
    if schema.node_spec(node.kind())?.role == Role::Table { tables.insert(path.clone()); }
    for (index, child) in node.children().enumerate() {
        path.push(index as u32);
        collect_table_paths(child, path, schema, tables)?;
        path.pop();
    }
    Ok(())
}
impl Step {
    /// path を借用し履歴の結合文脈を安定させる。例: `step.path()`。
    /// Mượn path để ổn định ngữ cảnh gộp lịch sử. Ví dụ: `step.path()`.
    pub fn path(&self) -> &[u32] {
        match self { Self::ReplaceText { path, .. } | Self::RestoreText { path, .. } | Self::ReplaceChildren { path, .. } | Self::SetMarks { path, .. } | Self::SetAttributes { path, .. } => path }
    }
    /// 共有内容を含む論理 payload を返し予算を迂回させない。例: `step.payload_bytes()`。
    /// Trả payload logic kể cả nội dung chia sẻ để không vượt ngân sách. Ví dụ: `step.payload_bytes()`.
    pub fn payload_bytes(&self) -> Result<u64> {
        let content = match self {
            Self::ReplaceText { insert, .. } => insert.len() as u64,
            Self::RestoreText { insert, .. } => insert.len_bytes() as u64,
            Self::ReplaceChildren { insert, .. } => insert.iter().try_fold(0u64, |total, node| total.checked_add(node.metrics().payload_bytes).ok_or(EditorError::Overflow))?,
            Self::SetMarks { marks, .. } => marks.iter().map(|mark| mark.kind.len() as u64 + attributes_bytes(&mark.attributes) + 8).sum(),
            Self::SetAttributes { attributes, .. } => attributes_bytes(attributes),
        };
        content.checked_add(self.path().len() as u64 * 4 + 24).ok_or(EditorError::Overflow)
    }
}
