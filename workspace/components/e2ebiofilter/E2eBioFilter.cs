using System;
using DNAPlatform.Core;
[McpServer("e2e-demo", Version = "1.0.0")]
[Description("E2E test component")]
public class E2eBioFilter {
  [Range(10, 100)]
  public int Cutoff { get; set; } = 50;
  [McpTool("e2e_check_seq", "Checks sequence length")]
  public object Run(string sequence) { Console.WriteLine("LEN=" + sequence.Length); return new { len = sequence.Length }; }
}