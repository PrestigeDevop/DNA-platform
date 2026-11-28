using System;

namespace DNAPlatform.Core.Attributes;

/// <summary>
/// Marks a C# class as a native Model Context Protocol (MCP) server module
/// automatically discovered by the DeNovoAutomata platform and Inspector UI.
/// </summary>
[AttributeUsage(AttributeTargets.Class, AllowMultiple = false, Inherited = false)]
public sealed class McpServerAttribute : Attribute
{
    public string Name { get; }
    public string Version { get; set; } = "1.0.0";
    public string Category { get; set; } = "Genomics";

    public McpServerAttribute(string name)
    {
        Name = name ?? throw new ArgumentNullException(nameof(name));
    }
}

/// <summary>
/// Exposes a C# method as an executable MCP tool (`tools/list` & `tools/call`)
/// and registers it in the Agent Tool Registry.
/// </summary>
[AttributeUsage(AttributeTargets.Method, AllowMultiple = false, Inherited = false)]
public sealed class McpToolAttribute : Attribute
{
    public string Name { get; }
    public string Description { get; }
    public bool RequiresApproval { get; set; } = false;

    public McpToolAttribute(string name, string description = "")
    {
        Name = name ?? throw new ArgumentNullException(nameof(name));
        Description = description ?? string.Empty;
    }
}

/// <summary>
/// Describes a parameter on an [McpTool] method for JSON Schema generation
/// and Agent system context injection.
/// </summary>
[AttributeUsage(AttributeTargets.Parameter, AllowMultiple = false, Inherited = false)]
public sealed class McpParameterAttribute : Attribute
{
    public string Description { get; }
    public bool Required { get; set; } = true;

    public McpParameterAttribute(string description, bool required = true)
    {
        Description = description ?? string.Empty;
        Required = required;
    }
}

/// <summary>
/// Declares numeric range bounds for Unity-style Workflow Canvas Inspector sliders.
/// </summary>
[AttributeUsage(AttributeTargets.Property, AllowMultiple = false, Inherited = false)]
public sealed class RangeAttribute : Attribute
{
    public double Min { get; }
    public double Max { get; }
    public double Step { get; set; } = 0.05;

    public RangeAttribute(double min, double max)
    {
        Min = min;
        Max = max;
    }
}
