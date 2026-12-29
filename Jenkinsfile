import org.jenkinsci.plugins.workflow.steps.FlowInterruptedException

pipeline {
    agent { label 'linux' }

    options {
        disableConcurrentBuilds()
        buildDiscarder(logRotator(daysToKeepStr: '30', numToKeepStr: '30', artifactDaysToKeepStr: '30', artifactNumToKeepStr: '10'))
        timeout(time: 90, unit: 'MINUTES')
        skipDefaultCheckout(true)
    }

    parameters {
        booleanParam(name: 'RUN_WINDOWS_PACKAGE', defaultValue: true, description: 'Build and package Windows native executable and NSIS installer on a Windows agent.')
        booleanParam(name: 'PUBLISH_GITHUB_RELEASE', defaultValue: false, description: 'Publish release artifacts to GitHub Release. Requires v* tag and GitHub credentials.')
        string(name: 'GITHUB_REPOSITORY', defaultValue: 'RafiKK98/disksage', description: 'GitHub owner/repository slug for release publishing.')
        string(name: 'GITHUB_CREDENTIALS_ID', defaultValue: 'github-disksage-release', description: 'Jenkins secret text credentials ID for GitHub API release access.')
    }

    environment {
        CI = 'true'
        WINDOWS_AGENT_LABEL = 'windows'
        WINDOWS_AGENT_WAIT_SECONDS = '30'
        WINDOWS_ARTIFACTS_STASHED = 'false'
        RELEASE_TAG = ''
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
                script {
                    def tag = env.TAG_NAME?.trim()
                    if (!tag) {
                        tag = sh(script: "git tag --points-at HEAD --list 'v*' | sort -V | tail -n 1", returnStdout: true).trim()
                    }
                    if (tag ==~ /^v[0-9A-Za-z][0-9A-Za-z._-]*$/) {
                        env.RELEASE_TAG = tag
                    }
                    def buildContext = env.BRANCH_NAME ?: (env.RELEASE_TAG ? "tag ${env.RELEASE_TAG}" : 'manual')
                    currentBuild.description = "${env.BUILD_NUMBER} (${buildContext})"
                }
            }
        }

        stage('Validate Toolchains') {
            steps {
                sh '''
                    set -euo pipefail
                    for tool in bun rustc cargo docker git curl awk; do
                        if ! command -v "$tool" >/dev/null 2>&1; then
                            echo "Required tool missing on Linux agent: $tool" >&2
                            exit 1
                        fi
                    done

                    expected_bun="$(tr -d '[:space:]' < .bun-version)"
                    actual_bun="$(bun --version)"
                    if [ "$actual_bun" != "$expected_bun" ]; then
                        echo "Bun version mismatch: expected $expected_bun, found $actual_bun" >&2
                        exit 1
                    fi

                    expected_rust="$(tr -d '[:space:]' < .rust-version)"
                    actual_rust="$(rustc --version | awk '{print $2}')"
                    if [ "$actual_rust" != "$expected_rust" ]; then
                        echo "Rust version mismatch: expected $expected_rust, found $actual_rust" >&2
                        exit 1
                    fi

                    rustc --version
                    cargo --version
                    bun --version
                    docker --version
                    docker compose version
                '''
            }
        }

        stage('Install Frontend Dependencies') {
            steps {
                sh 'bun install --frozen-lockfile'
            }
        }

        stage('Frontend Format, Lint, and Typecheck') {
            steps {
                sh '''
                    set -euo pipefail
                    bun run format:check
                    bun run lint
                    bun run typecheck
                '''
            }
        }

        stage('Frontend Tests') {
            steps {
                sh 'bun run test'
            }
        }

        stage('Rust Format and Clippy') {
            steps {
                sh '''
                    set -euo pipefail
                    cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
                    cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets --all-features -- -D warnings
                '''
            }
        }

        stage('Rust Tests') {
            steps {
                sh 'cargo test --manifest-path src-tauri/Cargo.toml --locked --all-targets'
            }
        }

        stage('Frontend Production Build') {
            steps {
                sh 'bun run build'
            }
        }

        stage('Docker CI Validation') {
            steps {
                sh '''
                    set -euo pipefail
                    project="disksage-ci-$(printf '%s' "${BUILD_TAG:-local}-${EXECUTOR_NUMBER:-0}" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9_-' '-')"
                    project="${project%-}"
                    printf '%s\\n' "$project" > .jenkins-compose-project
                    export COMPOSE_PROJECT_NAME="$project"
                    validation_placeholder='ci-validation-only-not-a-jenkins-secret'
                    JENKINS_AGENT_SECRET="$validation_placeholder" docker compose config --quiet
                    JENKINS_AGENT_SECRET="$validation_placeholder" docker compose build ci
                    JENKINS_AGENT_SECRET="$validation_placeholder" docker compose run --rm ci
                '''
            }
        }

        stage('Windows Release Package') {
            when {
                expression { params.RUN_WINDOWS_PACKAGE != false }
            }
            agent none
            steps {
                script {
                    def acquired = false
                    try {
                        timeout(time: env.WINDOWS_AGENT_WAIT_SECONDS.toInteger(), unit: 'SECONDS') {
                            node(env.WINDOWS_AGENT_LABEL) {
                                acquired = true
                                timeout(time: 45, unit: 'MINUTES') {
                                    try {
                                        deleteDir()
                                        checkout scm
                                        powershell script: '& "$env:WORKSPACE/scripts/windows-release.ps1"'
                                        stash name: 'windows-release-artifacts', includes: 'artifacts/windows/**', allowEmpty: false
                                        env.WINDOWS_ARTIFACTS_STASHED = 'true'
                                        echo "Windows release packaging successfully completed and artifacts stashed."
                                    } finally {
                                        deleteDir()
                                    }
                                }
                            }
                        }
                    } catch (FlowInterruptedException e) {
                        if (acquired) {
                            throw e
                        }
                        env.WINDOWS_ARTIFACTS_STASHED = 'false'
                        currentBuild.description = "${currentBuild.description} | Windows release skipped (no agent)"
                        unstable("Windows release packaging skipped: no online Windows agent matched label '${env.WINDOWS_AGENT_LABEL}' within ${env.WINDOWS_AGENT_WAIT_SECONDS} seconds.")
                    }
                }
            }
        }

        stage('Archive Release Artifacts') {
            when {
                expression { env.WINDOWS_ARTIFACTS_STASHED == 'true' }
            }
            steps {
                sh '''
                    set -euo pipefail
                    rm -rf artifacts/windows
                '''
                unstash 'windows-release-artifacts'
                archiveArtifacts artifacts: 'artifacts/windows/**', fingerprint: true, allowEmptyArchive: false
            }
        }

        stage('Publish GitHub Release') {
            when {
                expression { params.PUBLISH_GITHUB_RELEASE == true }
            }
            steps {
                script {
                    if (!env.RELEASE_TAG) {
                        error("Publishing GitHub Release failed: HEAD does not have an explicit v* release tag.")
                    }
                    if (env.WINDOWS_ARTIFACTS_STASHED != 'true') {
                        error("Publishing GitHub Release failed: Windows release artifacts were not produced or stashed.")
                    }
                    withEnv(["GITHUB_REPOSITORY=${params.GITHUB_REPOSITORY.trim()}", "RELEASE_TAG=${env.RELEASE_TAG}"]) {
                        withCredentials([string(credentialsId: params.GITHUB_CREDENTIALS_ID.trim(), variable: 'GITHUB_TOKEN')]) {
                            sh '''
                                set -euo pipefail
                                bash scripts/publish-github-release.sh \
                                    --artifacts "artifacts/windows" \
                                    --repo "$GITHUB_REPOSITORY" \
                                    --tag "$RELEASE_TAG"
                            '''
                        }
                    }
                }
            }
        }
    }

    post {
        always {
            sh '''
                set +e
                project_file=".jenkins-compose-project"
                if [ -f "$project_file" ]; then
                    project=$(cat "$project_file")
                    if [ -n "$project" ]; then
                        docker compose -p "$project" down --volumes --remove-orphans || echo "Warning: failed to remove Compose project $project"
                    fi
                    rm -f "$project_file"
                fi
                rm -rf artifacts/windows
            '''
        }
    }
}
