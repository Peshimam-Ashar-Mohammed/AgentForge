package com.agentforge;

import com.agentforge.config.AppProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

@SpringBootApplication
@EnableConfigurationProperties(AppProperties.class)
public class AgentForgeApplication {
    public static void main(String[] args) {
        SpringApplication.run(AgentForgeApplication.class, args);
    }
}
