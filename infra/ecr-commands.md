# Amazon ECR Build & Push Commands

Set your AWS account ID, region, and repository name:

```bash
export AWS_ACCOUNT_ID="123456789012"
export AWS_REGION="us-east-1"
export ECR_REPO_NAME="react-deploy-build-server"
export IMAGE_TAG="latest"
export ECR_URI="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/${ECR_REPO_NAME}"
```

## 1. Create the ECR Repository (one-time)

```bash
aws ecr create-repository \
  --repository-name "${ECR_REPO_NAME}" \
  --region "${AWS_REGION}" \
  --image-scanning-configuration scanOnPush=true
```

## 2. Authenticate Docker to ECR

```bash
aws ecr get-login-password --region "${AWS_REGION}" \
  | docker login --username AWS --password-stdin "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
```

## 3. Build for Fargate (`linux/amd64`), Tag, and Push

Run from the repository root:

```bash
docker build --platform linux/amd64 -t "${ECR_REPO_NAME}:${IMAGE_TAG}" ./build-server
docker tag "${ECR_REPO_NAME}:${IMAGE_TAG}" "${ECR_URI}:${IMAGE_TAG}"
docker push "${ECR_URI}:${IMAGE_TAG}"
```

> Tip: For immutable rollouts, also tag and push with a git commit SHA (`git rev-parse --short HEAD`) and update `infra/ecs-task-definition.json`.

## 4. Register the ECS Task Definition

Replace placeholders (`<AWS_ACCOUNT_ID>`, `<AWS_REGION>`, `<AWS_S3_BUCKET>`, `<KAFKA_BROKER_HOST:PORT>`) in `infra/ecs-task-definition.json`, then register:

```bash
aws ecs register-task-definition \
  --cli-input-json file://infra/ecs-task-definition.json \
  --region "${AWS_REGION}"
```
