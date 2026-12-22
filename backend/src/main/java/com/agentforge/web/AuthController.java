package com.agentforge.web;

import com.agentforge.domain.AuditLog;
import com.agentforge.domain.Enums;
import com.agentforge.domain.User;
import com.agentforge.repository.AuditLogRepository;
import com.agentforge.repository.UserRepository;
import com.agentforge.security.JwtService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    public record LoginRequest(@Email @NotBlank String email, @NotBlank String password) {}
    public record RegisterRequest(@Email @NotBlank String email,
                                  @NotBlank @Size(min = 2, max = 100) String displayName,
                                  @NotBlank @Size(min = 8, max = 100) String password) {}
    public record UserDto(String id, String email, String displayName, String role) {}
    public record AuthResponse(String token, UserDto user) {}

    private final UserRepository userRepository;
    private final AuditLogRepository auditLogRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    public AuthController(UserRepository userRepository,
                          AuditLogRepository auditLogRepository,
                          PasswordEncoder passwordEncoder,
                          JwtService jwtService) {
        this.userRepository = userRepository;
        this.auditLogRepository = auditLogRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
    }

    @PostMapping("/login")
    public AuthResponse login(@Valid @RequestBody LoginRequest req) {
        User user = userRepository.findByEmailIgnoreCase(req.email().trim())
                .orElseThrow(() -> new IllegalArgumentException("Invalid email or password"));
        if (!user.isActive() || !passwordEncoder.matches(req.password(), user.getPasswordHash())) {
            throw new IllegalArgumentException("Invalid email or password");
        }
        String token = jwtService.generateToken(user);
        auditLogRepository.save(new AuditLog(user.getEmail(), "LOGIN", "USER", user.getId(), "{}"));
        return new AuthResponse(token, toDto(user));
    }

    @PostMapping("/register")
    public AuthResponse register(@Valid @RequestBody RegisterRequest req) {
        String email = req.email().trim().toLowerCase();
        if (userRepository.existsByEmailIgnoreCase(email)) {
            throw new IllegalStateException("An account with this email already exists");
        }
        User user = new User();
        user.setEmail(email);
        user.setDisplayName(req.displayName().trim());
        user.setPasswordHash(passwordEncoder.encode(req.password()));
        user.setRole(Enums.UserRole.OPERATOR);
        user.setActive(true);
        user = userRepository.save(user);
        String token = jwtService.generateToken(user);
        auditLogRepository.save(new AuditLog(user.getEmail(), "REGISTER", "USER", user.getId(), "{}"));
        return new AuthResponse(token, toDto(user));
    }

    @GetMapping("/me")
    public UserDto me(Authentication auth) {
        User user = userRepository.findByEmailIgnoreCase(auth.getName())
                .orElseThrow(() -> new IllegalArgumentException("User not found"));
        return toDto(user);
    }

    @GetMapping("/status")
    public Map<String, Object> status(Authentication auth) {
        return Map.of("authenticated", auth != null, "user", auth == null ? "" : auth.getName());
    }

    private UserDto toDto(User u) {
        return new UserDto(u.getId(), u.getEmail(), u.getDisplayName(), u.getRole().name());
    }
}
