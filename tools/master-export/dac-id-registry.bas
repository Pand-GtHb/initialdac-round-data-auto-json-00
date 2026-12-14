Attribute VB_Name = "DacIdRegistry"
Option Explicit

Private Const SHEET_A As String = "DAC_ID_STATE_A"
Private Const SHEET_B As String = "DAC_ID_STATE_B"
Private Const STATE_MARKER As String = "dac-master-id-state-v1"
Private Const CHUNK_SIZE As Long = 30000

Private Sub RegistryFail(ByVal message As String)
    Err.Raise vbObjectError + 601, , message
End Sub

Private Function RegistryDict() As Object
    Set RegistryDict = CreateObject("Scripting.Dictionary")
    RegistryDict.CompareMode = vbBinaryCompare
End Function

Private Function RegistrySheet(ByVal wb As Workbook, ByVal name As String) As Object
    On Error Resume Next
    Set RegistrySheet = wb.Sheets(name)
    On Error GoTo 0
End Function

Private Function RegistryHash(ByVal text As String) As String
    Dim a As Double, b As Double, i As Long
    a = 1
    For i = 1 To Len(text)
        a = (a + AscW(Mid$(text, i, 1))) Mod 65521
        b = (b + a) Mod 65521
    Next i
    RegistryHash = CStr(CLng(a)) & ":" & CStr(CLng(b))
End Function

Private Function RegistryCollections(ByVal masterType As String) As Variant
    Select Case masterType
        Case "AREA_Master": RegistryCollections = Array("areas")
        Case "CAR_Master": RegistryCollections = Array("vehicles")
        Case "ROUND_Master": RegistryCollections = Array("courses", "seasons", "rounds")
        Case "STORE_Master": RegistryCollections = Array("stores")
        Case "TEAM_Master": RegistryCollections = Array("teams")
        Case "CARD_Master": RegistryCollections = Array("cards")
        Case "RANK_Master", "CORD_Master": RegistryCollections = Array()
        Case Else: RegistryFail "未対応のマスターです: " & masterType
    End Select
End Function

Private Sub RegistryRemoveFields(ByVal item As Object, ByVal names As Variant)
    Dim name As Variant
    For Each name In names
        If item.Exists(CStr(name)) Then item.Remove CStr(name)
    Next name
End Sub

' Keep matching keys and fields that Excel does not regenerate, including unknown
' extension fields. CARD_Master numbers are never retained.
Private Function DacRegistryCompact(ByVal masterType As String, ByVal data As Object) As Object
    Dim result As Object, copy As Object, item As Variant, name As Variant, fields As Variant
    Dim details As Object
    Set result = RegistryDict()
    Set copy = DacParseJson(DacWriteJson(data))
    For Each name In RegistryCollections(masterType)
        If Not copy.Exists(CStr(name)) Then RegistryFail masterType & "に必要な一覧がありません: " & CStr(name)
        If Not IsObject(copy(CStr(name))) Then RegistryFail masterType & "の一覧が不正です: " & CStr(name)
        If TypeName(copy(CStr(name))) <> "Collection" Then RegistryFail masterType & "の一覧が不正です: " & CStr(name)
        For Each item In copy(CStr(name))
            If Not IsObject(item) Then RegistryFail masterType & "の項目が不正です"
            If TypeName(item) <> "Dictionary" Then RegistryFail masterType & "の項目が不正です"
            Select Case CStr(name)
                Case "vehicles"
                    fields = Array("legacyNo", "modelName", "manufacturer", "officialUrl", _
                                   "courseAttribute", "routeType", "migrationNote", "source")
                    If item.Exists("details") Then
                        If Not IsObject(item("details")) Then RegistryFail "車種の詳細が不正です"
                        Set details = item("details")
                        If TypeName(details) <> "Dictionary" Then RegistryFail "車種の詳細が不正です"
                        RegistryRemoveFields details, Array("alternateModelLabel", "drive", "courseAttribute", _
                            "routeType", "tuningStyle", "power", "cornering", "stability")
                        If details.Count = 0 Then item.Remove "details"
                    End If
                Case "courses"
                    fields = Array("location", "direction", "courseAttribute", "difficulty", _
                                   "officialUrl", "selectable", "source", "migrationNote")
                Case "seasons": fields = Array()
                Case "rounds": fields = Array("seasonId", "roundLabel", "startDate", "endDate", "source", "courseIds")
                Case "areas": fields = Array("source")
                Case "stores": fields = Array("source")
                Case "teams": fields = Array("number", "source")
                Case "cards"
                    fields = Array("number", "teamId", "teamLabel", "currentRank", "source", "activeSlots", "garage")
                Case Else: RegistryFail "未対応の一覧です: " & CStr(name)
            End Select
            RegistryRemoveFields item, fields
        Next item
        result.Add CStr(name), copy(CStr(name))
    Next name
    Set DacRegistryCompact = result
End Function

Private Sub RegistryValidate(ByVal root As Object)
    Dim typ As Variant, name As Variant, data As Object, item As Variant
    If Not root.Exists("kind") Or Not root.Exists("masters") Then RegistryFail "ID管理データが不正です"
    If CStr(root("kind")) <> STATE_MARKER Then RegistryFail "ID管理データの形式が不正です"
    If Not IsObject(root("masters")) Then RegistryFail "ID管理データが不正です"
    If TypeName(root("masters")) <> "Dictionary" Then RegistryFail "ID管理データが不正です"
    For Each typ In MasterTypes()
        If Not root("masters").Exists(CStr(typ)) Then RegistryFail "ID管理データに種類がありません: " & CStr(typ)
        Set data = root("masters")(CStr(typ))
        If TypeName(data) <> "Dictionary" Then RegistryFail "ID管理データが不正です: " & CStr(typ)
        For Each name In RegistryCollections(CStr(typ))
            If Not data.Exists(CStr(name)) Then RegistryFail "ID管理データに一覧がありません: " & CStr(name)
            If Not IsObject(data(CStr(name))) Then RegistryFail "ID管理データの一覧が不正です: " & CStr(name)
            If TypeName(data(CStr(name))) <> "Collection" Then RegistryFail "ID管理データの一覧が不正です: " & CStr(name)
            For Each item In data(CStr(name))
                If Not IsObject(item) Then RegistryFail "ID管理データの項目が不正です"
                If TypeName(item) <> "Dictionary" Then RegistryFail "ID管理データの項目が不正です"
                If Not item.Exists("id") Then RegistryFail "ID管理データにIDがありません"
                If Len(CStr(item("id"))) = 0 Then RegistryFail "ID管理データに空のIDがあります"
                If CStr(name) = "cards" Then
                    If item.Exists("number") Then RegistryFail "ID管理データにカード番号が含まれています"
                End If
            Next item
        Next name
    Next typ
End Sub

Public Function DacNewRegistry() As Object
    Dim root As Object, masters As Object
    Set root = RegistryDict()
    Set masters = RegistryDict()
    root.Add "kind", STATE_MARKER
    root.Add "masters", masters
    Set DacNewRegistry = root
End Function

Public Sub DacRegistrySet(ByVal state As Object, ByVal masterType As String, ByVal data As Object)
    Dim compact As Object, masters As Object
    Set compact = DacRegistryCompact(masterType, data)
    Set masters = state("masters")
    If masters.Exists(masterType) Then masters.Remove masterType
    masters.Add masterType, compact
End Sub

Public Function DacRegistryData(ByVal state As Object, ByVal masterType As String) As Object
    Set DacRegistryData = DacParseJson(DacWriteJson(state("masters")(masterType)))
End Function

Private Sub RegistryWriteSheet(ByVal sheet As Worksheet, ByVal state As Object, ByVal sequence As Long)
    Dim text As String, i As Long, row As Long, chunks As Long
    RegistryValidate state
    text = DacWriteJson(state)
    chunks = (Len(text) + CHUNK_SIZE - 1) \ CHUNK_SIZE
    If chunks + 3 > sheet.Rows.Count Then RegistryFail "ID管理データがシートの上限を超えました"
    sheet.Cells.ClearContents
    sheet.Range("A1").Value2 = STATE_MARKER
    sheet.Range("B1").Value2 = sequence
    sheet.Range("C1").Value2 = Len(text)
    sheet.Range("D1").NumberFormat = "@"
    sheet.Range("D1").Value2 = RegistryHash(text)
    sheet.Range("E1").Value2 = chunks
    sheet.Range("A4:A" & CStr(chunks + 3)).NumberFormat = "@"
    row = 4
    For i = 1 To Len(text) Step CHUNK_SIZE
        sheet.Cells(row, 1).Value2 = Mid$(text, i, CHUNK_SIZE)
        row = row + 1
    Next i
End Sub

Private Function RegistryReadSheet(ByVal sheet As Object, ByRef sequence As Long) As Object
    Dim text As String, part As String, row As Long, chunks As Long, length As Long, root As Object
    If TypeName(sheet) <> "Worksheet" Then RegistryFail "ID管理シートの種類が不正です"
    If CStr(sheet.Range("A1").Value2) <> STATE_MARKER Then RegistryFail "ID管理シートの形式が不正です: " & sheet.Name
    If Not IsNumeric(sheet.Range("B1").Value2) Or Not IsNumeric(sheet.Range("C1").Value2) Or _
       Not IsNumeric(sheet.Range("E1").Value2) Then RegistryFail "ID管理シートの見出しが不正です: " & sheet.Name
    sequence = CLng(sheet.Range("B1").Value2)
    length = CLng(sheet.Range("C1").Value2)
    chunks = CLng(sheet.Range("E1").Value2)
    If sequence < 1 Or length < 2 Or chunks < 1 Then RegistryFail "ID管理シートの見出しが不正です: " & sheet.Name
    If chunks <> (length + CHUNK_SIZE - 1) \ CHUNK_SIZE Or chunks + 3 > sheet.Rows.Count Then _
        RegistryFail "ID管理データの長さが不正です: " & sheet.Name
    For row = 4 To chunks + 3
        part = CStr(sheet.Cells(row, 1).Value2)
        If row < chunks + 3 And Len(part) <> CHUNK_SIZE Then RegistryFail "ID管理データが欠けています: " & sheet.Name
        text = text & part
    Next row
    If Len(text) <> length Or RegistryHash(text) <> CStr(sheet.Range("D1").Value2) Then _
        RegistryFail "ID管理データが破損しています: " & sheet.Name
    Set root = DacParseJson(text)
    RegistryValidate root
    Set RegistryReadSheet = root
End Function

Public Function DacLoadRegistry(ByVal wb As Workbook, ByRef sequence As Long) As Object
    Dim a As Object, b As Object, first As Object, second As Object, sa As Long, sb As Long
    Set a = RegistrySheet(wb, SHEET_A)
    Set b = RegistrySheet(wb, SHEET_B)
    If a Is Nothing Or b Is Nothing Then _
        RegistryFail "ID管理シートがありません。初回移行を実行するか、正しいバックアップから復元してください。"
    Set first = RegistryReadSheet(a, sa)
    Set second = RegistryReadSheet(b, sb)
    If Abs(CDbl(sa) - CDbl(sb)) <> 1 Then RegistryFail "ID管理シートの更新番号が不正です"
    If sa > sb Then
        sequence = sa
        Set DacLoadRegistry = first
    Else
        sequence = sb
        Set DacLoadRegistry = second
    End If
End Function

Public Sub DacInitializeRegistry(ByVal wb As Workbook, ByVal state As Object)
    Dim a As Worksheet, b As Worksheet
    If Not RegistrySheet(wb, SHEET_A) Is Nothing Or Not RegistrySheet(wb, SHEET_B) Is Nothing Then _
        RegistryFail "ID管理シートが既にあります。既存の管理情報は上書きしません。"
    If wb.ReadOnly Or wb.ProtectStructure Then RegistryFail "データブックが読み取り専用か、ブック構成が保護されています"
    RegistryValidate state
    Set a = wb.Worksheets.Add(After:=wb.Worksheets(wb.Worksheets.Count))
    a.Name = SHEET_A
    RegistryWriteSheet a, state, 1
    a.Visible = xlSheetVeryHidden
    Set b = wb.Worksheets.Add(After:=wb.Worksheets(wb.Worksheets.Count))
    b.Name = SHEET_B
    RegistryWriteSheet b, state, 2
    b.Visible = xlSheetVeryHidden
    wb.Save
    If Not wb.Saved Then RegistryFail "ID管理シートを保存できませんでした"
End Sub

Public Sub DacSaveRegistry(ByVal wb As Workbook, ByVal state As Object, ByVal expected As Long, _
                           ByVal expectedText As String)
    Dim current As Object, a As Object, b As Object, ignored As Object
    Dim sa As Long, sb As Long
    If wb.ReadOnly Or wb.ProtectStructure Then RegistryFail "データブックが読み取り専用か、ブック構成が保護されています"
    Set current = DacLoadRegistry(wb, sa)
    If sa <> expected Then RegistryFail "出力中にID管理データが変更されました"
    If DacWriteJson(current) <> expectedText Then RegistryFail "出力中にID管理データの内容が変更されました"
    Set a = RegistrySheet(wb, SHEET_A)
    Set b = RegistrySheet(wb, SHEET_B)
    Set ignored = RegistryReadSheet(a, sa)
    Set ignored = RegistryReadSheet(b, sb)
    If expected = 2147483647 Then RegistryFail "ID管理データの更新番号が上限に達しました"
    If sa < sb Then
        RegistryWriteSheet a, state, expected + 1
    Else
        RegistryWriteSheet b, state, expected + 1
    End If
    wb.Save
    If Not wb.Saved Then RegistryFail "ID管理シートを保存できませんでした"
End Sub
