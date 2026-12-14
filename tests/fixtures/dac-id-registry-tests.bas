Attribute VB_Name = "DacIdRegistryTests"
Option Explicit

Private Sub TestAssert(ByVal condition As Boolean, ByVal message As String)
    If Not condition Then Err.Raise vbObjectError + 801, , message
End Sub

Private Function TestData(ByVal json As String) As Object
    Set TestData = DacParseJson(json)
End Function

Private Function TestState() As Object
    Dim state As Object
    Set state = DacNewRegistry()
    DacRegistrySet state, "AREA_Master", TestData("{""areas"":[{""id"":""area-1"",""label"":""Area A"",""legacyCode"":1,""aliases"":[""Area alias""]}]}")
    DacRegistrySet state, "CAR_Master", TestData("{""vehicles"":[{""id"":""vehicle-1"",""label"":""Car A"",""modelName"":""old"",""details"":{""drive"":""old"",""extra"":""keep""}}]}")
    DacRegistrySet state, "ROUND_Master", TestData("{""courses"":[{""id"":""course-1"",""legacyNo"":1,""label"":""Course A""}],""seasons"":[{""id"":""season-1"",""label"":""S1""}],""rounds"":[{""id"":""round-1"",""sourceLabel"":""S1R1""}]}")
    DacRegistrySet state, "STORE_Master", TestData("{""stores"":[{""id"":""store-1"",""areaId"":""area-1"",""label"":""Shop A"",""aliases"":[""Old shop""],""operatingStatus"":""open""}]}")
    DacRegistrySet state, "TEAM_Master", TestData("{""teams"":[{""id"":""team-1"",""label"":""Team A"",""homeStoreId"":""store-1"",""homeStoreLabel"":""Shop A""}]}")
    DacRegistrySet state, "CARD_Master", TestData("{""cards"":[{""id"":""card-1"",""label"":""Card A"",""number"":""must-remove"",""onlineEnabled"":true,""onlineEnabledBasis"":""verified"",""custom"":""keep""}]}")
    DacRegistrySet state, "RANK_Master", TestData("{}")
    DacRegistrySet state, "CORD_Master", TestData("{}")
    Set TestState = state
End Function

Private Sub TestRetainedData(ByVal state As Object)
    Dim data As Object, item As Object
    Set data = DacRegistryData(state, "CARD_Master")
    Set item = data("cards")(1)
    TestAssert Not item.Exists("number"), "Card number was retained."
    TestAssert item("id") = "card-1" And item("onlineEnabled") = True, "Card identity or online status changed."
    TestAssert item("custom") = "keep", "Additional card metadata was lost."
    Set data = DacRegistryData(state, "STORE_Master")
    Set item = data("stores")(1)
    TestAssert item("aliases")(1) = "Old shop", "Store alias was lost."
    TestAssert item("operatingStatus") = "open", "Store status was lost."
    Set data = DacRegistryData(state, "TEAM_Master")
    Set item = data("teams")(1)
    TestAssert item("homeStoreId") = "store-1", "Team store ID was lost."
    Set data = DacRegistryData(state, "CAR_Master")
    Set item = data("vehicles")(1)
    TestAssert Not item.Exists("modelName"), "Regenerated vehicle fields were retained."
    TestAssert item("details")("extra") = "keep", "Additional vehicle metadata was lost."
End Sub

Private Sub TestCorruptStateRejected(ByVal wb As Workbook)
    Dim testBook As Workbook, source As Worksheet, target As Worksheet
    Dim state As Object, sequence As Long, rejected As Boolean, name As Variant, lastRow As Long
    Dim message As String
    On Error GoTo Failed
    Set testBook = Workbooks.Add(xlWBATWorksheet)
    For Each name In Array("DAC_ID_STATE_A", "DAC_ID_STATE_B")
        Set source = wb.Worksheets(CStr(name))
        If CStr(name) = "DAC_ID_STATE_A" Then
            Set target = testBook.Worksheets(1)
        Else
            Set target = testBook.Worksheets.Add(After:=testBook.Worksheets(testBook.Worksheets.Count))
        End If
        target.Name = CStr(name)
        lastRow = CLng(source.Range("E1").Value2) + 3
        target.Range("A1:E" & lastRow).NumberFormat = "@"
        target.Range("A1:E" & lastRow).Value2 = source.Range("A1:E" & lastRow).Value2
    Next name
    testBook.Worksheets("DAC_ID_STATE_A").Range("A4").Value2 = "corrupted"
    On Error Resume Next
    Set state = DacLoadRegistry(testBook, sequence)
    rejected = (Err.Number <> 0)
    Err.Clear
    On Error GoTo Failed
    TestAssert rejected, "A corrupted registry was accepted."
    testBook.Close SaveChanges:=False
    Exit Sub
Failed:
    message = Err.Description
    On Error Resume Next
    If Not testBook Is Nothing Then testBook.Close SaveChanges:=False
    On Error GoTo 0
    Err.Raise vbObjectError + 802, , message
End Sub

Private Sub TestStaleStateRejected(ByVal wb As Workbook, ByVal state As Object, ByVal sequence As Long)
    Dim rejected As Boolean
    On Error Resume Next
    DacSaveRegistry wb, state, sequence, "stale"
    rejected = (Err.Number <> 0)
    Err.Clear
    On Error GoTo 0
    TestAssert rejected, "A stale registry update was accepted."
    TestAssert wb.Saved, "A rejected stale update modified the workbook."
End Sub

Public Sub 架空ID管理テスト()
    Dim wb As Workbook, state As Object, loaded As Object, data As Object, item As Object
    Dim fso As Object, choice As Variant, path As String, expected As String, stage As String
    Dim sequence As Long, message As String
    On Error GoTo Failed
    stage = "保存先の選択"
    choice = Application.GetSaveAsFilename("dac-id-registry-test-" & Format$(Now, "yyyymmdd_hhnnss") & ".xlsx", _
                                           "Excel ファイル (*.xlsx), *.xlsx")
    If VarType(choice) = vbBoolean Then Exit Sub
    path = CStr(choice)
    If LCase$(Right$(path, 5)) <> ".xlsx" Then Err.Raise 5, , "Choose an .xlsx filename."
    Set fso = CreateObject("Scripting.FileSystemObject")
    If fso.FileExists(path) Then Err.Raise 5, , "同名ファイルがあります。新しい名前を指定してください。"
    stage = "架空データの準備"
    Set state = TestState()
    TestRetainedData state
    stage = "新規テストブックの作成"
    Set wb = Workbooks.Add(xlWBATWorksheet)
    stage = "新規テストブックの初回保存"
    wb.SaveAs Filename:=path, FileFormat:=xlOpenXMLWorkbook
    stage = "ID管理情報の初回保存"
    DacInitializeRegistry wb, state
    stage = "ID管理情報の読み込み"
    Set loaded = DacLoadRegistry(wb, sequence)
    TestAssert sequence = 2, "Initial registry sequence is incorrect."
    TestRetainedData loaded
    TestStaleStateRejected wb, loaded, sequence
    expected = DacWriteJson(loaded)
    Set data = DacRegistryData(loaded, "CARD_Master")
    Set item = TestData("{""id"":""card-2"",""label"":""Card B""}")
    data("cards").Add item
    DacRegistrySet loaded, "CARD_Master", data
    stage = "ID管理情報の更新・保存"
    DacSaveRegistry wb, loaded, sequence, expected
    wb.Close SaveChanges:=False
    Set wb = Nothing
    stage = "更新済みテストブックの再読み込み"
    Set wb = Workbooks.Open(path)
    Set loaded = DacLoadRegistry(wb, sequence)
    TestAssert sequence = 3, "Updated registry sequence was not saved."
    TestRetainedData loaded
    Set data = DacRegistryData(loaded, "CARD_Master")
    TestAssert data("cards").Count = 2, "The added card ID was not saved."
    TestAssert data("cards")(2)("id") = "card-2", "The added card ID changed."
    stage = "破損検出"
    TestCorruptStateRejected wb
    wb.Close SaveChanges:=False
    Set wb = Nothing
    stage = "再読み込み後の確認"
    Set wb = Workbooks.Open(path)
    Set loaded = DacLoadRegistry(wb, sequence)
    TestAssert sequence = 3, "Discarding a corrupted edit did not preserve the saved registry."
    wb.Close SaveChanges:=False
    Set wb = Nothing
    MsgBox "架空ID管理テストに成功しました。" & vbCrLf & path & vbCrLf & _
           "このテストはID管理のみで、マスター出力全体の検証ではありません。", vbInformation
    Exit Sub
Failed:
    message = "処理: " & stage & vbCrLf & Err.Description
    If Len(path) > 0 Then message = message & vbCrLf & "テスト保存先: " & path
    On Error Resume Next
    If Not wb Is Nothing Then wb.Close SaveChanges:=False
    On Error GoTo 0
    MsgBox "架空ID管理テストに失敗しました。" & vbCrLf & message, vbExclamation
End Sub

Private Function TestDictionary() As Object
    Set TestDictionary = CreateObject("Scripting.Dictionary")
    TestDictionary.CompareMode = vbBinaryCompare
End Function

Private Function TestOutputData(ByVal outputs As Object, ByVal masterType As String) As Object
    Dim root As Object
    Set root = DacParseJson(CStr(outputs(masterType)))
    TestAssert CStr(root("masterType")) = masterType, "Unexpected master type."
    Set TestOutputData = root("data")
End Function

Private Sub TestMissingStoreRejected(ByVal wb As Workbook, ByVal state As Object)
    Dim selected As Object, outputs As Object, rejected As Boolean, before As String
    Set selected = TestDictionary()
    selected.Add "STORE_Master", True
    Set outputs = TestDictionary()
    before = DacWriteJson(state)
    wb.Worksheets("都道府県別店舗").Range("B3").Value2 = "Renamed shop"
    On Error Resume Next
    DacBuildSelectedMasters wb, selected, state, outputs
    rejected = (Err.Number <> 0)
    Err.Clear
    On Error GoTo 0
    TestAssert rejected, "A removed or renamed store was accepted."
    TestAssert DacWriteJson(state) = before, "A failed export modified the registry."
End Sub

Public Sub 架空マスター統合テスト()
    Dim fso As Object, candidate As Variant, folder As String, source As String, runFolder As String
    Dim baseline As Object, wb As Workbook, opened As Workbook, state As Object, data As Object
    Dim selected As Object, outputs As Object, root As Object, typ As Variant
    Dim sequence As Long, expected As String, newId As String, stage As String, message As String
    Dim opponentPath As String, opponentCount As Long
    On Error GoTo Failed
    stage = "架空の移行元の選択"
    candidate = Application.GetOpenFilename("JSON ファイル (*.json), *.json", , _
                                            "架空データの synthetic-settings.json を選択")
    If VarType(candidate) = vbBoolean Then Exit Sub
    Set fso = CreateObject("Scripting.FileSystemObject")
    folder = fso.GetParentFolderName(CStr(candidate))
    TestAssert LCase$(fso.GetFileName(folder)) = "vba-master-fixture", "指定されたフォルダーは架空テスト用ではありません。"
    TestAssert LCase$(fso.GetFileName(CStr(candidate))) = "synthetic-settings.json", "架空テスト用のJSONを選択してください。"
    Set baseline = DacParseJson(ReadUtf8(CStr(candidate)))
    TestAssert baseline("kind") = "dac-settings-bundle", "架空テスト用JSONが不正です。"
    TestAssert baseline("common")("vehicles")(1)("id") = "vehicle-old", "架空テスト用JSONが不正です。"
    source = fso.BuildPath(folder, "Data-シーズン6.xlsx")
    TestAssert fso.FileExists(source), "架空テスト用ブックがありません。"
    For Each opened In Application.Workbooks
        If StrComp(opened.Name, "Data-シーズン6.xlsx", vbTextCompare) = 0 Then _
            Err.Raise vbObjectError + 803, , "同名のデータブックが開いています。実データを閉じず、別のExcelでテストしてください。"
    Next opened
    stage = "架空ブックのコピー作成"
    runFolder = fso.BuildPath(folder, "run-" & Format$(Now, "yyyymmdd_hhnnss"))
    If fso.FolderExists(runFolder) Then Err.Raise 5, , "同名のテストフォルダーがあります。少し待って再実行してください。"
    fso.CreateFolder runFolder
    fso.CopyFile source, fso.BuildPath(runFolder, "Data-シーズン6.xlsx"), False
    Set wb = Workbooks.Open(fso.BuildPath(runFolder, "Data-シーズン6.xlsx"))
    stage = "初回移行"
    DacMigrateMasterIds wb, CStr(candidate)
    Set state = DacLoadRegistry(wb, sequence)
    TestAssert sequence = 2, "初回移行の更新番号が不正です。"
    expected = DacWriteJson(state)
    Set selected = TestDictionary()
    For Each typ In MasterTypes()
        selected.Add CStr(typ), True
    Next typ
    stage = "全種類の生成とID・属性の確認"
    Set outputs = TestDictionary()
    DacBuildSelectedMasters wb, selected, state, outputs
    TestAssert outputs.Count = 8, "全種類の生成件数が不正です。"
    Set data = TestOutputData(outputs, "AREA_Master")
    TestAssert data("areas")(1)("id") = "area-old", "エリアIDが変化しました。"
    TestAssert data("areas")(1)("aliases")(1) = "Old area", "エリアの別名が消えました。"
    Set data = TestOutputData(outputs, "STORE_Master")
    TestAssert data("stores")(1)("id") = "store-old", "店舗IDが変化しました。"
    TestAssert data("stores")(1)("aliases")(1) = "Old shop", "店舗の別名が消えました。"
    TestAssert data("stores")(1)("operatingStatus") = "open", "店舗の営業状態が変化しました。"
    Set data = TestOutputData(outputs, "CAR_Master")
    TestAssert data("vehicles")(1)("id") = "vehicle-old", "車種IDが変化しました。"
    Set data = TestOutputData(outputs, "ROUND_Master")
    TestAssert data("courses")(1)("id") = "course-old", "コースIDが変化しました。"
    TestAssert data("rounds")(1)("id") = "round-old", "ラウンドIDが変化しました。"
    Set data = TestOutputData(outputs, "TEAM_Master")
    TestAssert data("teams")(1)("homeStoreId") = "store-old", "チームの店舗IDが変化しました。"
    Set data = TestOutputData(outputs, "CARD_Master")
    TestAssert data("cards")(1)("id") = "card-old", "カードIDが変化しました。"
    TestAssert data("cards")(1)("onlineEnabled") = True, "オンライン対象値が変化しました。"
    TestAssert Not data("cards")(1).Exists("number"), "カード番号が含まれています。"
    DacSaveRegistry wb, state, sequence, expected
    stage = "カードのみの生成と未選択の参照を確認"
    Set state = DacLoadRegistry(wb, sequence)
    Set selected = TestDictionary()
    selected.Add "CARD_Master", True
    Set outputs = TestDictionary()
    DacBuildSelectedMasters wb, selected, state, outputs
    TestAssert outputs.Count = 1 And outputs.Exists("CARD_Master"), "選択していない種類が生成されました。"
    Set data = TestOutputData(outputs, "CARD_Master")
    TestAssert data("cards")(1)("teamId") = "team-old", "未選択のチームIDが変化しました。"
    TestAssert data("cards")(1)("activeSlots")(1)("vehicleId") = "vehicle-old", "未選択の車種IDが変化しました。"
    stage = "対戦履歴の生成"
    opponentPath = fso.BuildPath(runFolder, "04_OPPONENT_Master.json")
    opponentCount = OPPONENT_Master_ExportToPath(opponentPath)
    TestAssert opponentCount = 1, "対戦履歴の件数が不正です。"
    Set root = DacParseJson(ReadUtf8(opponentPath))
    TestAssert root("records").Count = 1, "対戦履歴JSONの件数が不正です。"
    stage = "店舗追加と選択した種類のみの生成"
    wb.Worksheets("都道府県別店舗").Range("B4").Value2 = "Shop B"
    wb.Save
    Set state = DacLoadRegistry(wb, sequence)
    expected = DacWriteJson(state)
    Set selected = TestDictionary()
    selected.Add "STORE_Master", True
    Set outputs = TestDictionary()
    DacBuildSelectedMasters wb, selected, state, outputs
    TestAssert outputs.Count = 1 And outputs.Exists("STORE_Master"), "選択していない種類が生成されました。"
    Set data = TestOutputData(outputs, "STORE_Master")
    TestAssert data("stores").Count = 2, "新しい店舗が生成されませんでした。"
    TestAssert data("stores")(1)("id") = "store-old", "既存の店舗IDが変化しました。"
    newId = CStr(data("stores")(2)("id"))
    TestAssert Len(newId) > 0 And newId <> "store-old", "新しい店舗IDが不正です。"
    DacSaveRegistry wb, state, sequence, expected
    stage = "２回目の生成でID維持を確認"
    Set state = DacLoadRegistry(wb, sequence)
    Set outputs = TestDictionary()
    DacBuildSelectedMasters wb, selected, state, outputs
    Set data = TestOutputData(outputs, "STORE_Master")
    TestAssert data("stores")(2)("id") = newId, "新しい店舗IDが再生成時に変化しました。"
    stage = "削除・改名の検出"
    TestMissingStoreRejected wb, state
    wb.Close SaveChanges:=False
    Set wb = Nothing
    MsgBox "架空マスター統合テストに成功しました。" & vbCrLf & runFolder & vbCrLf & _
           "画面からの各出力操作と実データの検証は含みません。", vbInformation
    Exit Sub
Failed:
    message = "処理: " & stage & vbCrLf & Err.Description
    If Len(runFolder) > 0 Then message = message & vbCrLf & "テストフォルダー: " & runFolder
    On Error Resume Next
    If Not wb Is Nothing Then wb.Close SaveChanges:=False
    On Error GoTo 0
    MsgBox "架空マスター統合テストに失敗しました。" & vbCrLf & message, vbExclamation
End Sub

Private Function TestOutputFolder(ByVal fso As Object, ByVal parent As String, ByVal prefix As String) As String
    Dim folder As Object, matches As Long
    For Each folder In fso.GetFolder(parent).SubFolders
        If Left$(CStr(folder.Name), Len(prefix)) = prefix Then
            matches = matches + 1
            TestOutputFolder = CStr(folder.Path)
        End If
    Next folder
    TestAssert matches = 1, prefix & "の出力フォルダーが見つからないか、複数あります。"
End Function

Private Sub TestOutputFiles(ByVal fso As Object, ByVal folder As String, ByVal names As Variant)
    Dim name As Variant, count As Long
    For Each name In names
        TestAssert fso.FileExists(fso.BuildPath(folder, CStr(name))), "出力ファイルがありません: " & CStr(name)
        count = count + 1
    Next name
    TestAssert fso.GetFolder(folder).Files.Count = count, "選択していないファイルが出力されています。"
    TestAssert fso.GetFolder(folder).SubFolders.Count = 0, "予期しないフォルダーがあります。"
End Sub

Public Sub 架空出力画面テスト()
    Dim fso As Object, choice As Variant, selectedPath As String, inputFolder As String
    Dim fixtureFolder As String, runFolder As String, folder As String, stage As String, message As String
    Dim wb As Workbook, opened As Workbook, state As Object, sequence As Long
    On Error GoTo Failed
    stage = "架空テストブックの選択"
    choice = Application.GetOpenFilename("Excel ファイル (*.xlsx), *.xlsx", , _
                                        "統合テストの run- フォルダー内の架空ブックを選択")
    If VarType(choice) = vbBoolean Then Exit Sub
    Set fso = CreateObject("Scripting.FileSystemObject")
    selectedPath = CStr(choice)
    inputFolder = fso.GetParentFolderName(selectedPath)
    fixtureFolder = fso.GetParentFolderName(inputFolder)
    TestAssert LCase$(fso.GetFileName(selectedPath)) = LCase$("Data-シーズン6.xlsx"), "架空ブックを選択してください。"
    TestAssert Left$(LCase$(fso.GetFileName(inputFolder)), 4) = "run-", "統合テストのrun-フォルダーを選択してください。"
    TestAssert LCase$(fso.GetFileName(fixtureFolder)) = "vba-master-fixture", "架空テスト用のフォルダーではありません。"
    For Each opened In Application.Workbooks
        If StrComp(opened.Name, "Data-シーズン6.xlsx", vbTextCompare) = 0 Then _
            Err.Raise vbObjectError + 804, , "同名のデータブックが開いています。実データを閉じず、別のExcelでテストしてください。"
    Next opened
    stage = "架空ブックのコピー作成"
    runFolder = fso.BuildPath(fixtureFolder, "ui-" & Format$(Now, "yyyymmdd_hhnnss"))
    If fso.FolderExists(runFolder) Then Err.Raise 5, , "同名のテストフォルダーがあります。少し待って再実行してください。"
    fso.CreateFolder runFolder
    fso.CopyFile selectedPath, fso.BuildPath(runFolder, "Data-シーズン6.xlsx"), False
    Set wb = Workbooks.Open(fso.BuildPath(runFolder, "Data-シーズン6.xlsx"))
    Set state = DacLoadRegistry(wb, sequence)
    wb.Worksheets("都道府県別店舗").Range("B3").Value2 = "Shop A"
    wb.Save
    stage = "全マスター出力"
    MsgBox "全マスター出力の保存先として、次のフォルダーを選択してください。" & vbCrLf & runFolder, vbInformation
    全マスター出力
    folder = TestOutputFolder(fso, runFolder, "DAC_Master_")
    TestOutputFiles fso, folder, Array("01_STORE_Master.json", "02_TEAM_Master.json", _
        "03_CARD_Master.json", "04_OPPONENT_Master.json", "05_ROUND_Master.json", _
        "06_CAR_Master.json", "07_RANK_Master.json", "08_AREA_Master.json", "09_CODE_Master.json")
    stage = "日次マスター出力"
    MsgBox "日次マスター出力の保存先として、同じフォルダーを選択してください。" & vbCrLf & runFolder, vbInformation
    日次マスター出力
    folder = TestOutputFolder(fso, runFolder, "DAC_Daily_")
    TestOutputFiles fso, folder, Array("01_STORE_Master.json", "02_TEAM_Master.json", _
                                     "03_CARD_Master.json", "04_OPPONENT_Master.json")
    stage = "タイミングマスター出力"
    MsgBox "タイミング更新で「3」を入力し、同じフォルダーを保存先に選択してください。" & vbCrLf & runFolder, vbInformation
    タイミングマスター出力
    folder = TestOutputFolder(fso, runFolder, "DAC_Timing_")
    TestOutputFiles fso, folder, Array("07_RANK_Master.json")
    stage = "個別カード出力"
    MsgBox "個別カードの保存先を、次のファイル名で指定してください。" & vbCrLf & _
           fso.BuildPath(runFolder, "individual-card.json"), vbInformation
    CARD_Master出力
    TestAssert fso.FileExists(fso.BuildPath(runFolder, "individual-card.json")), "個別カードの出力が見つかりません。"
    wb.Close SaveChanges:=False
    Set wb = Nothing
    MsgBox "架空出力画面テストに成功しました。" & vbCrLf & runFolder & vbCrLf & _
           "実データでの検証は含みません。", vbInformation
    Exit Sub
Failed:
    message = "処理: " & stage & vbCrLf & Err.Description
    If Len(runFolder) > 0 Then message = message & vbCrLf & "テストフォルダー: " & runFolder
    On Error Resume Next
    If Not wb Is Nothing Then wb.Close SaveChanges:=False
    On Error GoTo 0
    MsgBox "架空出力画面テストに失敗しました。" & vbCrLf & message, vbExclamation
End Sub
