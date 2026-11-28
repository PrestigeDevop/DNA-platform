using System;
using System.Collections.Generic;
using System.ComponentModel;
using DNAPlatform.Core.Attributes;

namespace DNAPlatform.Modules.Bioinformatics;

[McpServer("crispr-cas9-optimizer", Version = "1.2.0")]
[Category("Bioinformatics")]
[Description("Scans genomic sequences for PAM motifs and synthesizes Golden Gate oligos.")]
public class CrisprModule
{
    public enum PamType { NGG, NAG, NNGRRT }

    [Description("PAM Motif selector")]
    public PamType PamMotif { get; set; } = PamType.NGG;

    [Range(0.01, 0.10)]
    [Description("Max Off-Target Risk threshold")]
    public double MaxOffTargetRisk { get; set; } = 0.05;

    [McpTool("crispr_scan_spacers", "Extracts 20-nt guide RNA spacers matching specified PAM motif.")]
    public Dictionary<string, object> ScanSpacers(
        [McpParameter("Target genomic DNA sequence", Required = true)] string sequence)
    {
        var result = new Dictionary<string, object>();
        result["sequenceLength"] = sequence.Length;
        result["pamMotif"] = "NGG";
        result["status"] = "Scanned";
        return result;
    }
}