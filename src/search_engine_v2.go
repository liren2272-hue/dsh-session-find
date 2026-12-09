package main

// 位图倒排索引全文检索：n-gram postings 用 bitset 表示，交集用位运算（Lucene/Tantivy 核心手段）。
// 文档带 Kind 维度（session/memory/document/runtime），检索时可按来源过滤。
import (
    "bufio"
    "encoding/gob"
    "encoding/json"
    "fmt"
    "os"
    "sort"
    "strings"
    "time"
    "unicode/utf8"
)

type Doc struct { Sid, Title, Body, Kind string }

type Index struct {
    Docs     []Doc
    Postings map[string][]uint64
    DF       map[string]int
}

func grams(s string, n int) []string {
    rs := []rune(s)
    out := make([]string, 0, len(rs))
    if len(rs) < n {
        for _, r := range rs { out = append(out, string(r)) }
        return out
    }
    for i := 0; i+n <= len(rs); i++ {
        out = append(out, string(rs[i:i+n]))
    }
    return out
}

func setBit(b []uint64, i int) { b[i/64] |= uint64(1) << uint(i%64) }
func ones(x uint64) int { c := 0; for x != 0 { x &= x-1; c++ }; return c }

func build(src, dst string) {
    t0 := time.Now()
    f, err := os.Open(src); if err != nil { panic(err) }
    defer f.Close()
    idx := &Index{Postings: map[string][]uint64{}, DF: map[string]int{}}
    counts := map[string]int{}
    sc := bufio.NewScanner(f)
    sc.Buffer(make([]byte, 1024*1024), 1024*1024*64)
    for sc.Scan() {
        var d Doc
        if json.Unmarshal(sc.Bytes(), &d) != nil || d.Body == "" { continue }
        if d.Kind == "" { d.Kind = "session" }
        i := len(idx.Docs)
        idx.Docs = append(idx.Docs, d)
        counts[d.Kind]++
        seen := map[string]bool{}
        for _, g := range grams(d.Body, 2) { seen[g] = true }
        for _, g := range grams(d.Body, 1) { seen[g] = true }
        for g := range seen {
            bs := idx.Postings[g]
            if bs == nil { bs = make([]uint64, 64); idx.Postings[g] = bs }
            for i/64 >= len(bs) { bs = append(bs, 0) }
            setBit(bs, i)
            idx.Postings[g] = bs
        }
    }
    words := (len(idx.Docs)+63)/64
    for g, bs := range idx.Postings {
        if len(bs) > words { bs = bs[:words] }
        idx.Postings[g] = bs
        c := 0; for _, w := range bs { c += ones(w) }; idx.DF[g] = c
    }
    o, err := os.Create(dst); if err != nil { panic(err) }
    defer o.Close()
    if err := gob.NewEncoder(o).Encode(idx); err != nil { panic(err) }
    st, _ := os.Stat(dst)
    byKind, _ := json.Marshal(counts)
    fmt.Printf("built %d docs, %d grams, %d bytes, %v, kinds=%s" + string(rune(10)), len(idx.Docs), len(idx.Postings), st.Size(), time.Since(t0), byKind)
}

type Result struct { Sid, Title, Snippet, Kind string; Score float64 }

func snippet(body, q string, w int) string {
    rs := []rune(q)
    key := q
    if utf8.RuneCountInString(q) > 2 { key = string(rs[:2]) }
    i := strings.Index(body, key)
    if i < 0 { if len(body) > w*2 { return body[:w*2] }; return body }
    a := i - w; if a < 0 { a = 0 }
    e := i + len(key) + w; if e > len(body) { e = len(body) }
    return "…" + body[a:i] + ">>>" + body[i:i+len(key)] + "<<<" + body[i+len(key):e] + "…"
}

// search 在可选 kind 过滤下检索；kind 为空表示全部来源。
// 第二个返回值是该查询在 kind 过滤下的命中总数（截断前），用于前端显示真实条数。
func search(idx *Index, q, kind string, limit int) ([]Result, int, map[string]int) {
    gs := grams(q, 2)
    if len(gs) == 0 { return nil, 0, map[string]int{} }
    words := (len(idx.Docs)+63)/64
    bits := make([]uint64, words)
    for k, g := range gs {
        pb := idx.Postings[g]
        if pb == nil { return nil, 0, map[string]int{} }
        if k == 0 { copy(bits, pb) } else { for i := range bits { bits[i] &= pb[i] } }
    }
    N := float64(len(idx.Docs))
    type hit struct { i int; score float64 }
    var hits []hit
    perKind := map[string]int{}
    for i := 0; i < len(idx.Docs); i++ {
        if bits[i/64] & (uint64(1)<<uint(i%64)) == 0 { continue }
        perKind[idx.Docs[i].Kind]++
        if kind != "" && kind != "all" && idx.Docs[i].Kind != kind { continue }
        sc := 0.0; for _, g := range gs { sc += 1.0/(1.0+float64(idx.DF[g])/N) }
        hits = append(hits, hit{i, sc})
    }
    sort.Slice(hits, func(a,b int) bool {
        if hits[a].score == hits[b].score { return hits[a].i < hits[b].i }
        return hits[a].score > hits[b].score
    })
    total := len(hits)
    if len(hits) > limit { hits = hits[:limit] }
    out := make([]Result, 0, len(hits))
    for _, h := range hits {
        d := idx.Docs[h.i]
        out = append(out, Result{d.Sid, d.Title, snippet(d.Body, q, 90), d.Kind, h.score})
    }
    return out, total, perKind
}

func load(path string) (*Index, time.Duration) {
    t0 := time.Now()
    f, err := os.Open(path); if err != nil { panic(err) }
    defer f.Close()
    var idx Index
    if err := gob.NewDecoder(f).Decode(&idx); err != nil { panic(err) }
    return &idx, time.Since(t0)
}

func query(idxPath, q, kind string, limit int) {
    idx, tLoad := load(idxPath)
    t0 := time.Now()
    out, total, _ := search(idx, q, kind, limit)
    b, _ := json.MarshalIndent(out, "", "  ")
    fmt.Println(string(b))
    fmt.Fprintf(os.Stderr, "query %q kind=%q: %d/%d hits, load %v, search %v" + string(rune(10)), q, kind, len(out), total, tLoad, time.Since(t0))
}

// server 逐行读 JSON 请求：{"q":"...","kind":"session|memory|document|runtime|all","limit":20}
func server(idxPath string) {
    idx, tLoad := load(idxPath)
    fmt.Fprintf(os.Stderr, "loaded %d docs, %d grams in %v" + string(rune(10)), len(idx.Docs), len(idx.Postings), tLoad)
    sc := bufio.NewScanner(os.Stdin)
    sc.Buffer(make([]byte, 1024*1024), 1024*1024*4)
    for sc.Scan() {
        line := strings.TrimSpace(sc.Text())
        if line == "" { continue }
        req := struct { Q, Kind string; Limit int }{}
        if json.Unmarshal([]byte(line), &req) != nil {
            req.Q = line
        }
        if req.Limit <= 0 { req.Limit = 20 }
        t0 := time.Now()
        out, total, perKind := search(idx, req.Q, req.Kind, req.Limit)
        b, _ := json.Marshal(struct {
            Total   int            `json:"total"`
            PerKind map[string]int `json:"perKind"`
            Items   []Result       `json:"items"`
        }{total, perKind, out})
        fmt.Println(string(b))
        fmt.Fprintf(os.Stderr, "  [%v] %d/%d hits" + string(rune(10)), time.Since(t0), len(out), total)
    }
}

func main() {
    if len(os.Args) < 3 {
        fmt.Println("usage: session-find-engine build <jsonl> <out.gob> | query <gob> <query> [kind] [limit] | server <gob>")
        return
    }
    switch os.Args[1] {
    case "build": build(os.Args[2], os.Args[3])
    case "server": server(os.Args[2])
    case "query":
        kind := "all"; if len(os.Args) > 4 { kind = os.Args[4] }
        lim := 20; if len(os.Args) > 5 { fmt.Sscan(os.Args[5], &lim) }
        query(os.Args[2], os.Args[3], kind, lim)
    }
}