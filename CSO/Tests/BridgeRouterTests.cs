using System.Reflection;

namespace SessionOrganiser.Tests;

/// <summary>R03: every message the board can send parses into its record and
/// reaches the host method of the same name; anything else is dropped without harm.</summary>
public class BridgeRouterTests
{
    private sealed class FakeHost : IBridgeHost
    {
        public readonly List<Inbound> Calls = [];
        public bool Throw;

        private Task Note(Inbound m)
        {
            Calls.Add(m);
            if (Throw) throw new InvalidOperationException("handler failed");
            return Task.CompletedTask;
        }

        public Task Ready(Inbound.Ready m) => Note(m);
        public Task Refresh(Inbound.Refresh m) => Note(m);
        public Task RefreshUsage(Inbound.RefreshUsage m) => Note(m);
        public Task Counts(Inbound.Counts m) => Note(m);
        public Task Browse(Inbound.Browse m) => Note(m);
        public Task AddAllProjects(Inbound.AddAllProjects m) => Note(m);
        public Task SetRoot(Inbound.SetRoot m) => Note(m);
        public Task RemoveRoot(Inbound.RemoveRoot m) => Note(m);
        public Task OpenFolder(Inbound.OpenFolder m) => Note(m);
        public Task CopySessionPath(Inbound.CopySessionPath m) => Note(m);
        public Task OpenVsCode(Inbound.OpenVsCode m) => Note(m);
        public Task OpenScratchpad(Inbound.OpenScratchpad m) => Note(m);
        public Task NewVsCodeSession(Inbound.NewVsCodeSession m) => Note(m);
        public Task ForkSession(Inbound.ForkSession m) => Note(m);
        public Task ForkSessionCopy(Inbound.ForkSessionCopy m) => Note(m);
        public Task RenameSession(Inbound.RenameSession m) => Note(m);
        public Task SetZoom(Inbound.SetZoom m) => Note(m);
        public Task FindInFiles(Inbound.FindInFiles m) => Note(m);
        public Task OpenFileAtLine(Inbound.OpenFileAtLine m) => Note(m);
        public Task GetExchanges(Inbound.GetExchanges m) => Note(m);
        public Task OpenUrl(Inbound.OpenUrl m) => Note(m);
        public Task RevealPath(Inbound.RevealPath m) => Note(m);
        public Task GitInventory(Inbound.GitInventory m) => Note(m);
        public Task GitDelete(Inbound.GitDelete m) => Note(m);
        public Task FindPr(Inbound.FindPr m) => Note(m);
        public Task OpenStore(Inbound.OpenStore m) => Note(m);
        public Task OpenDocs(Inbound.OpenDocs m) => Note(m);
        public Task OpenStoreFolder(Inbound.OpenStoreFolder m) => Note(m);
        public Task ReloadStore(Inbound.ReloadStore m) => Note(m);
        public Task Snapshot(Inbound.Snapshot m) => Note(m);
        public Task StoreStats(Inbound.StoreStats m) => Note(m);
        public Task PurgeSessions(Inbound.PurgeSessions m) => Note(m);
        public Task SaveTextFile(Inbound.SaveTextFile m) => Note(m);
        public Task SaveImage(Inbound.SaveImage m) => Note(m);
        public Task SaveFile(Inbound.SaveFile m) => Note(m);
        public Task Save(Inbound.Save m) => Note(m);
    }

    private static string[] Names(Type t) =>
        t.GetFields(BindingFlags.Public | BindingFlags.Static).Select(f => (string)f.GetRawConstantValue()!).ToArray();

    /// <summary>One message per name, in the shape index.html sends it.</summary>
    private static readonly Dictionary<string, string> Samples = new()
    {
        [Msg.Ready] = """{"type":"ready"}""",
        [Msg.Refresh] = """{"type":"refresh"}""",
        [Msg.RefreshUsage] = """{"type":"refreshUsage"}""",
        [Msg.Browse] = """{"type":"browse"}""",
        [Msg.AddAllProjects] = """{"type":"addAllProjects"}""",
        [Msg.NewVsCodeSession] = """{"type":"newVsCodeSession"}""",
        [Msg.OpenStore] = """{"type":"openStore"}""",
        [Msg.OpenDocs] = """{"type":"openDocs"}""",
        [Msg.OpenStoreFolder] = """{"type":"openStoreFolder"}""",
        [Msg.ReloadStore] = """{"type":"reloadStore"}""",
        [Msg.Snapshot] = """{"type":"snapshot"}""",
        [Msg.StoreStats] = """{"type":"storeStats"}""",
        [Msg.PurgeSessions] = """{"type":"purgeSessions","ids":["a","b"],"olderThanDays":90}""",
        [Msg.Counts] = """{"type":"counts","text":"3 sessions / 1 item"}""",
        [Msg.SetRoot] = """{"type":"setRoot","path":"C:\\x"}""",
        [Msg.RemoveRoot] = """{"type":"removeRoot","path":"C:\\x"}""",
        [Msg.OpenFolder] = """{"type":"openFolder","id":"abc"}""",
        [Msg.CopySessionPath] = """{"type":"copySessionPath","id":"abc"}""",
        [Msg.OpenVsCode] = """{"type":"openVsCode","id":"abc"}""",
        [Msg.OpenScratchpad] = """{"type":"openScratchpad","id":"abc"}""",
        [Msg.ForkSession] = """{"type":"forkSession","id":"abc","newId":"def","prompt":"go on"}""",
        [Msg.ForkSessionCopy] = """{"type":"forkSessionCopy","id":"abc","newId":"def"}""",
        [Msg.RenameSession] = """{"type":"renameSession","id":"abc","title":"New name"}""",
        [Msg.SetZoom] = """{"type":"setZoom","factor":1.25}""",
        [Msg.FindInFiles] = """{"type":"findInFiles","query":"needle","ids":["a","b"],"matchCase":true,"regex":false,"wholeWord":true}""",
        [Msg.OpenFileAtLine] = """{"type":"openFileAtLine","id":"abc","line":12,"col":3}""",
        [Msg.GetExchanges] = """{"type":"getExchanges","id":"abc","count":3,"tag":"pull"}""",
        [Msg.OpenUrl] = """{"type":"openUrl","url":"https://x.y/z"}""",
        [Msg.RevealPath] = """{"type":"revealPath","path":"C:\\x\\y.txt"}""",
        [Msg.GitInventory] = """{"type":"gitInventory","roots":["C:\\r1","C:\\r2"]}""",
        [Msg.GitDelete] = """{"type":"gitDelete","kind":"branch","root":"C:\\r","branch":"fix/x","path":"","force":true}""",
        [Msg.FindPr] = """{"type":"findPr","repoRoot":"C:\\r","path":"C:\\r\\wt","branch":"fix/x","sha":"abc1234"}""",
        [Msg.SaveTextFile] = """{"type":"saveTextFile","suggestedName":"CSO-report.md","text":"# hi"}""",
        [Msg.SaveImage] = """{"type":"saveImage","token":"t1","id":"abc","mediaType":"image/png","base64":"AAAA"}""",
        [Msg.SaveFile] = """{"type":"saveFile","token":"t2","id":"abc","name":"spec.pdf","base64":"AAAA"}""",
        [Msg.Save] = """{"type":"save","store":{"root":"C:\\r","buckets":[{"id":"b0","name":"Backlog"}],"cards":{"a":{"bucket":"b0"}},"tags":[]}}""",
    };

    [Fact]
    public async Task Every_message_name_has_a_sample_and_routes_to_the_handler_of_the_same_name()
    {
        foreach (var name in Names(typeof(Msg)))
        {
            Assert.True(Samples.TryGetValue(name, out var json), $"no sample message for '{name}'");
            var host = new FakeHost();
            await BridgeRouter.Dispatch(host, json!);
            var m = Assert.Single(host.Calls);
            Assert.Equal(char.ToUpperInvariant(name[0]) + name[1..], m.GetType().Name);
        }
    }

    [Fact]
    public void Fields_arrive_typed_with_the_board_s_defaults()
    {
        var fork = Assert.IsType<Inbound.ForkSession>(Inbound.Parse(Samples[Msg.ForkSession]));
        Assert.Equal(("abc", "def", "go on"), (fork.Id, fork.NewId, fork.Prompt));

        var ex = Assert.IsType<Inbound.GetExchanges>(Inbound.Parse(Samples[Msg.GetExchanges]));
        Assert.Equal(("abc", 3, "pull"), (ex.Id, ex.Count, ex.Tag));
        var bare = Assert.IsType<Inbound.GetExchanges>(Inbound.Parse("""{"type":"getExchanges","id":"abc"}"""));
        Assert.Equal((1, null, false), (bare.Count, bare.Tag, bare.OneSession));   // a report section: one exchange, no tag, the low ceiling
        var one = Assert.IsType<Inbound.GetExchanges>(Inbound.Parse("""{"type":"getExchanges","id":"abc","count":0,"oneSession":true}"""));
        Assert.True(one.OneSession);

        var purge = Assert.IsType<Inbound.PurgeSessions>(Inbound.Parse(Samples[Msg.PurgeSessions]));
        Assert.Equal(new[] { "a", "b" }, purge.Ids);
        Assert.Equal(90, purge.OlderThanDays);
        Assert.Null(Inbound.Parse("""{"type":"purgeSessions","ids":["a"]}"""));          // no days: refused, never "0 days"
        Assert.Null(Inbound.Parse("""{"type":"purgeSessions","olderThanDays":90}"""));    // no ids

        var at = Assert.IsType<Inbound.OpenFileAtLine>(Inbound.Parse("""{"type":"openFileAtLine","id":"abc"}"""));
        Assert.Equal((1, 1), (at.Line, at.Col));

        var find = Assert.IsType<Inbound.FindInFiles>(Inbound.Parse(Samples[Msg.FindInFiles]));
        Assert.Equal(("needle", true, false, true), (find.Query, find.MatchCase, find.Regex, find.WholeWord));
        Assert.Equal(new[] { "a", "b" }, find.Ids);
        var plainFind = Assert.IsType<Inbound.FindInFiles>(Inbound.Parse("""{"type":"findInFiles","query":"x","ids":[]}"""));
        Assert.False(plainFind.MatchCase || plainFind.Regex || plainFind.WholeWord);

        var del = Assert.IsType<Inbound.GitDelete>(Inbound.Parse(Samples[Msg.GitDelete]));
        Assert.Equal(("branch", @"C:\r", "fix/x", "", true), (del.Kind, del.Root, del.Branch, del.Path, del.Force));
        Assert.False(Assert.IsType<Inbound.GitDelete>(Inbound.Parse("""{"type":"gitDelete","kind":"branch"}""")).Force);

        Assert.Equal(1.25, Assert.IsType<Inbound.SetZoom>(Inbound.Parse(Samples[Msg.SetZoom])).Factor);

        var save = Assert.IsType<Inbound.Save>(Inbound.Parse(Samples[Msg.Save]));
        Assert.Equal(@"C:\r", save.Store!.Root);
        Assert.Equal("b0", save.Store.Cards["a"].Bucket);

        var pr = Assert.IsType<Inbound.FindPr>(Inbound.Parse(Samples[Msg.FindPr]));
        Assert.Equal(("fix/x", @"C:\r", @"C:\r\wt", "abc1234"), (pr.Branch, pr.RepoRoot, pr.Path, pr.Sha));

        var img = Assert.IsType<Inbound.SaveImage>(Inbound.Parse(Samples[Msg.SaveImage]));
        Assert.Equal(("t1", "abc", "AAAA", "image/png"), (img.Token, img.Id, img.Base64, img.MediaType));

        var file = Assert.IsType<Inbound.SaveFile>(Inbound.Parse(Samples[Msg.SaveFile]));
        Assert.Equal(("t2", "abc", "spec.pdf", "AAAA"), (file.Token, file.Id, file.Name, file.Base64));
    }

    [Theory]
    [InlineData("not json at all")]
    [InlineData("[1,2,3]")]
    [InlineData("{}")]
    [InlineData("""{"type":5}""")]
    [InlineData("""{"type":"nope"}""")]
    [InlineData("""{"type":"forkSession","id":"a"}""")]                 // no newId
    [InlineData("""{"type":"setZoom"}""")]                              // no factor
    [InlineData("""{"type":"setZoom","factor":"big"}""")]               // wrong shape
    [InlineData("""{"type":"save"}""")]                                 // no store
    [InlineData("""{"type":"openUrl"}""")]
    [InlineData("""{"type":"removeRoot"}""")]
    [InlineData("""{"type":"getExchanges","count":2}""")]               // no id
    public void Unknown_malformed_and_incomplete_messages_parse_to_nothing(string json) => Assert.Null(Inbound.Parse(json));

    [Fact]
    public async Task A_bad_message_reaches_no_handler_and_a_throwing_handler_is_contained()
    {
        var host = new FakeHost();
        await BridgeRouter.Dispatch(host, """{"type":"forkSession","id":"a"}""");
        await BridgeRouter.Dispatch(host, "garbage");
        Assert.Empty(host.Calls);

        host.Throw = true;
        await BridgeRouter.Dispatch(host, Samples[Msg.Refresh]);          // must not throw
        Assert.Single(host.Calls);
    }

    [Fact]
    public async Task Every_inbound_record_has_a_route()
    {
        var host = new FakeHost();
        var records = typeof(Inbound).GetNestedTypes().Where(t => t.IsSubclassOf(typeof(Inbound)));
        foreach (var r in records)
        {
            var ctor = r.GetConstructors().OrderBy(c => c.GetParameters().Length).First();
            var args = ctor.GetParameters().Select(p => p.HasDefaultValue ? p.DefaultValue : (p.ParameterType.IsValueType ? Activator.CreateInstance(p.ParameterType) : null)).ToArray();
            var instance = (Inbound)ctor.Invoke(args);
            await BridgeRouter.Route(host, instance);
        }
        Assert.Equal(records.Count(), host.Calls.Count);
    }

    [Fact]
    public void The_envelope_is_type_and_payload()
    {
        Assert.Equal("""{"type":"notice","payload":{"level":"ok","text":"Saved."}}""", Bridge.Envelope(Push.Notice, new NoticePayload("ok", "Saved.")));
    }
}
