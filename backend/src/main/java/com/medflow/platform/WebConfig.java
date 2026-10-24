package com.medflow.platform;

import com.medflow.license.LicenseInterceptor;
import java.io.IOException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.resource.PathResourceResolver;

@Configuration
public class WebConfig implements WebMvcConfigurer {
    @Value("${medflow.cors-origins}")
    private String[] origins;

    private final AuthInterceptor auth;
    private final PublicTenantInterceptor publicTenant;
    private final LicenseInterceptor license;

    public WebConfig(AuthInterceptor auth, PublicTenantInterceptor publicTenant, LicenseInterceptor license) {
        this.auth = auth;
        this.publicTenant = publicTenant;
        this.license = license;
    }

    @Override
    public void addCorsMappings(CorsRegistry r) {
        r.addMapping("/api/**").allowedOrigins(origins).allowedMethods("*");
    }

    @Override
    public void addInterceptors(InterceptorRegistry r) {
        r.addInterceptor(auth).addPathPatterns("/api/v1/**")
                .excludePathPatterns("/api/v1/auth/login", "/api/v1/auth/login/mfa", "/api/v1/auth/forgot", "/api/v1/auth/forgot/reset", "/api/v1/public/**");
        r.addInterceptor(publicTenant).addPathPatterns("/api/v1/public/**");
        r.addInterceptor(license).addPathPatterns("/api/v1/**")
                .excludePathPatterns("/api/v1/auth/**", "/api/v1/public/license/**", "/api/v1/public/setup", "/api/v1/public/recovery/**");
    }

    /**
     * Installed copies serve the web app from the same server (classpath:/static). Any path that is not a file is the
     * single-page app, so it gets index.html. In development (Vite) there is no static folder and this does nothing.
     */
    @Override
    public void addResourceHandlers(ResourceHandlerRegistry r) {
        if (!new ClassPathResource("static/index.html").exists()) return;
        r.addResourceHandler("/**").addResourceLocations("classpath:/static/").resourceChain(true)
                .addResolver(new PathResourceResolver() {
                    @Override
                    protected Resource getResource(String path, Resource location) throws IOException {
                        Resource found = super.getResource(path, location);
                        if (found != null) return found;
                        if (path.startsWith("api/")) return null;
                        return new ClassPathResource("static/index.html");
                    }
                });
    }
}
