package com.agentforge.tool.impl;

import com.agentforge.tool.ToolModels.Tool;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolInputField;
import org.springframework.stereotype.Component;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Component
public class DateTimeTool implements Tool {

    private static final ToolDefinition DEF = new ToolDefinition(
            "datetime",
            "Date and time utilities: current timestamp, format conversion, add/subtract offset, and duration diff.",
            "utility",
            false,
            List.of(
                    new ToolInputField("operation", "string", "Operation: now | add | diff | format", true, "now"),
                    new ToolInputField("timezone", "string", "IANA timezone (e.g. UTC, Asia/Kolkata, America/New_York)", false, "UTC"),
                    new ToolInputField("timestamp", "string", "ISO-8601 timestamp for add/diff/format", false, null),
                    new ToolInputField("otherTimestamp", "string", "Second ISO-8601 timestamp for diff", false, null),
                    new ToolInputField("amount", "number", "Units to add (negative to subtract)", false, 0),
                    new ToolInputField("unit", "string", "Unit for add: minutes | hours | days", false, "days"),
                    new ToolInputField("pattern", "string", "DateTimeFormatter pattern for format", false, "yyyy-MM-dd HH:mm:ss z")
            ),
            "Pure Java time computation. No external calls."
    );

    @Override
    public ToolDefinition definition() {
        return DEF;
    }

    @Override
    public Map<String, Object> execute(Map<String, Object> arguments) {
        String op = arguments.get("operation").toString().trim().toLowerCase();
        String tz = arguments.getOrDefault("timezone", "UTC").toString().trim();
        ZoneId zone = ZoneId.of(tz);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("operation", op);
        out.put("timezone", zone.getId());

        switch (op) {
            case "now" -> {
                ZonedDateTime now = ZonedDateTime.now(zone);
                out.put("iso", now.toOffsetDateTime().toString());
                out.put("date", now.toLocalDate().toString());
                out.put("time", now.toLocalTime().truncatedTo(ChronoUnit.SECONDS).toString());
                out.put("epochSeconds", now.toEpochSecond());
                out.put("dayOfWeek", now.getDayOfWeek().name());
            }
            case "add" -> {
                Instant base = parseInstant(arguments.get("timestamp"));
                long amount = (long) Double.parseDouble(arguments.getOrDefault("amount", 0).toString());
                String unit = arguments.getOrDefault("unit", "days").toString().toLowerCase();
                ChronoUnit cu = switch (unit) {
                    case "minutes", "minute" -> ChronoUnit.MINUTES;
                    case "hours", "hour" -> ChronoUnit.HOURS;
                    case "days", "day" -> ChronoUnit.DAYS;
                    default -> throw new IllegalArgumentException("Unsupported unit: " + unit);
                };
                ZonedDateTime result = base.plus(amount, cu).atZone(zone);
                out.put("input", base.toString());
                out.put("resultIso", result.toOffsetDateTime().toString());
                out.put("date", result.toLocalDate().toString());
            }
            case "diff" -> {
                Instant a = parseInstant(arguments.get("timestamp"));
                Instant b = arguments.get("otherTimestamp") == null
                        ? Instant.now()
                        : parseInstant(arguments.get("otherTimestamp"));
                Duration d = Duration.between(a, b);
                out.put("from", a.toString());
                out.put("to", b.toString());
                out.put("seconds", d.getSeconds());
                out.put("minutes", d.toMinutes());
                out.put("hours", d.toHours());
                out.put("days", d.toDays());
            }
            case "format" -> {
                Instant base = parseInstant(arguments.get("timestamp"));
                String pattern = arguments.getOrDefault("pattern", "yyyy-MM-dd HH:mm:ss z").toString();
                ZonedDateTime zdt = base.atZone(zone);
                out.put("iso", zdt.toOffsetDateTime().toString());
                out.put("formatted", DateTimeFormatter.ofPattern(pattern).format(zdt));
            }
            default -> throw new IllegalArgumentException("Unsupported operation: " + op);
        }
        return out;
    }

    private Instant parseInstant(Object raw) {
        if (raw == null || raw.toString().isBlank()) {
            return Instant.now();
        }
        String text = raw.toString().trim();
        try {
            return Instant.parse(text);
        } catch (Exception e) {
            try {
                return OffsetDateTime.parse(text).toInstant();
            } catch (Exception e2) {
                return LocalDate.parse(text).atStartOfDay(ZoneOffset.UTC).toInstant();
            }
        }
    }
}
