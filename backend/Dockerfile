# MedFlow API (cloud edition) as a container. Built on the server by deploy/docker-compose.yml.
# Stage 1: Maven + JDK 21 build the jar (tests are run on your PC before pushing).
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -B -q dependency:go-offline
COPY src src
RUN mvn -B -q -DskipTests package

# Stage 2: only the Java runtime and the jar, running as an unprivileged user.
FROM eclipse-temurin:21-jre
RUN useradd --system --create-home --home-dir /home/medflow medflow && mkdir -p /data && chown medflow /data
WORKDIR /app
COPY --from=build /src/target/medflow-backend-*.jar app.jar
USER medflow
EXPOSE 8080
# Heap may use 75% of the container's memory limit (mem_limit in docker-compose.yml).
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75 -XX:+UseSerialGC"
ENTRYPOINT ["java", "-jar", "app.jar"]
