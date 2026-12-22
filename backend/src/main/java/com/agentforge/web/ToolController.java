package com.agentforge.web;

import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolResult;
import com.agentforge.tool.ToolRegistry;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/tools")
public class ToolController {

    private final ToolRegistry toolRegistry;

    public ToolController(ToolRegistry toolRegistry) {
        this.toolRegistry = toolRegistry;
    }

    @GetMapping
    public List<ToolDefinition> list() {
        return toolRegistry.listDefinitions();
    }

    @GetMapping("/{name}")
    public ToolDefinition get(@PathVariable String name) {
        return toolRegistry.getDefinition(name)
                .orElseThrow(() -> new IllegalArgumentException("Unknown tool: " + name));
    }

    @PostMapping("/{name}/execute")
    public ToolResult execute(@PathVariable String name, @RequestBody(required = false) Map<String, Object> arguments) {
        return toolRegistry.execute(name, arguments == null ? Map.of() : arguments);
    }
}
