package com.agentforge.tool.impl;

import com.agentforge.tool.ToolModels.Tool;
import com.agentforge.tool.ToolModels.ToolDefinition;
import com.agentforge.tool.ToolModels.ToolInputField;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Component
public class CalculatorTool implements Tool {

    private static final ToolDefinition DEF = new ToolDefinition(
            "calculator",
            "Evaluates arithmetic expressions safely using a recursive-descent parser (no code execution or eval).",
            "utility",
            false,
            List.of(
                    new ToolInputField("expression", "string", "Arithmetic expression, e.g. '(1200 + 350) / 5'", true, null),
                    new ToolInputField("precision", "number", "Decimal rounding precision (0-10)", false, 4)
            ),
            "Pure in-memory math parser. Supports +, -, *, /, %, ^, parentheses, sqrt, abs, round, min, max."
    );

    @Override
    public ToolDefinition definition() {
        return DEF;
    }

    @Override
    public Map<String, Object> execute(Map<String, Object> arguments) {
        String expr = arguments.get("expression").toString().trim();
        if (expr.length() > 300) {
            throw new IllegalArgumentException("Expression exceeds maximum length of 300 characters");
        }
        int precision = parsePrecision(arguments.get("precision"));
        double value = new ExpressionParser(expr).parse();
        if (Double.isNaN(value) || Double.isInfinite(value)) {
            throw new IllegalArgumentException("Expression resulted in a non-finite number");
        }
        BigDecimal rounded = BigDecimal.valueOf(value).setScale(precision, RoundingMode.HALF_UP).stripTrailingZeros();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("expression", expr);
        out.put("result", rounded.doubleValue());
        out.put("formatted", rounded.toPlainString());
        return out;
    }

    private int parsePrecision(Object raw) {
        if (raw == null) return 4;
        int p = (int) Double.parseDouble(raw.toString());
        return Math.max(0, Math.min(10, p));
    }

    private static final class ExpressionParser {
        private final String input;
        private int pos = -1;
        private int ch;

        ExpressionParser(String input) {
            this.input = input;
        }

        double parse() {
            nextChar();
            double x = parseExpression();
            if (pos < input.length()) {
                throw new IllegalArgumentException("Unexpected character '" + (char) ch + "' at position " + pos);
            }
            return x;
        }

        private void nextChar() {
            ch = (++pos < input.length()) ? input.charAt(pos) : -1;
        }

        private boolean eat(int target) {
            while (ch == ' ' || ch == '\t' || ch == '\n') nextChar();
            if (ch == target) {
                nextChar();
                return true;
            }
            return false;
        }

        private double parseExpression() {
            double x = parseTerm();
            while (true) {
                if (eat('+')) x += parseTerm();
                else if (eat('-')) x -= parseTerm();
                else return x;
            }
        }

        private double parseTerm() {
            double x = parseFactor();
            while (true) {
                if (eat('*')) x *= parseFactor();
                else if (eat('/')) {
                    double d = parseFactor();
                    if (d == 0.0) throw new IllegalArgumentException("Division by zero");
                    x /= d;
                } else if (eat('%')) {
                    double d = parseFactor();
                    if (d == 0.0) throw new IllegalArgumentException("Modulo by zero");
                    x %= d;
                } else return x;
            }
        }

        private double parseFactor() {
            if (eat('+')) return +parseFactor();
            if (eat('-')) return -parseFactor();

            double x;
            int startPos = this.pos;
            if (eat('(')) {
                x = parseExpression();
                if (!eat(')')) throw new IllegalArgumentException("Missing closing parenthesis");
            } else if ((ch >= '0' && ch <= '9') || ch == '.') {
                while ((ch >= '0' && ch <= '9') || ch == '.') nextChar();
                x = Double.parseDouble(input.substring(startPos, this.pos));
            } else if (ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z') {
                while ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) nextChar();
                String func = input.substring(startPos, this.pos).toLowerCase();
                if (func.equals("pi")) {
                    x = Math.PI;
                } else if (eat('(')) {
                    double a = parseExpression();
                    if (func.equals("min") || func.equals("max")) {
                        if (!eat(',')) throw new IllegalArgumentException("Function '" + func + "' requires two arguments");
                        double b = parseExpression();
                        if (!eat(')')) throw new IllegalArgumentException("Missing closing parenthesis");
                        x = func.equals("min") ? Math.min(a, b) : Math.max(a, b);
                    } else {
                        if (!eat(')')) throw new IllegalArgumentException("Missing closing parenthesis");
                        x = switch (func) {
                            case "sqrt" -> {
                                if (a < 0) throw new IllegalArgumentException("Square root of negative number");
                                yield Math.sqrt(a);
                            }
                            case "abs" -> Math.abs(a);
                            case "round" -> Math.rint(a);
                            default -> throw new IllegalArgumentException("Unsupported function: " + func);
                        };
                    }
                } else {
                    throw new IllegalArgumentException("Unknown identifier: " + func);
                }
            } else {
                throw new IllegalArgumentException("Unexpected token at position " + pos);
            }

            if (eat('^')) x = Math.pow(x, parseFactor());
            return x;
        }
    }
}
