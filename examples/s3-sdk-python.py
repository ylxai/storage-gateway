"""
Example: Using Storage Gateway with Boto3 (Python)

Install dependencies:
pip install boto3
"""

import boto3
from botocore.config import Config

# Configure S3 client to use Storage Gateway
s3 = boto3.client(
    's3',
    region_name='auto',
    endpoint_url='https://your-worker.your-subdomain.workers.dev',
    aws_access_key_id='your_s3_access_key',
    aws_secret_access_key='your_s3_secret_key',
    config=Config(
        s3={'addressing_style': 'path'},  # Required for path-style URLs
        signature_version='s3v4',
    )
)

# Example: Upload a file to 'images' bucket (routed to Cloudinary)
def upload_image():
    with open('example.jpg', 'rb') as f:
        s3.put_object(
            Bucket='images',
            Key='photos/example.jpg',
            Body=f,
            ContentType='image/jpeg'
        )
    print('Image uploaded!')

# Example: Upload a document to 'documents' bucket (routed to R2)
def upload_document():
    with open('report.pdf', 'rb') as f:
        s3.put_object(
            Bucket='documents',
            Key='reports/q1-2024.pdf',
            Body=f,
            ContentType='application/pdf'
        )
    print('Document uploaded!')

# Example: Download a file
def download_file():
    response = s3.get_object(
        Bucket='documents',
        Key='reports/q1-2024.pdf'
    )
    data = response['Body'].read()
    print(f'Downloaded: {len(data)} bytes')
    return data

# Example: List files in a bucket
def list_files():
    response = s3.list_objects_v2(
        Bucket='images',
        Prefix='photos/'
    )
    for obj in response.get('Contents', []):
        print(f"  {obj['Key']} ({obj['Size']} bytes)")

# Example: Delete a file
def delete_file():
    s3.delete_object(
        Bucket='documents',
        Key='reports/old-report.pdf'
    )
    print('File deleted!')

# Run examples
if __name__ == '__main__':
    print("Uploading image...")
    upload_image()
    
    print("\nUploading document...")
    upload_document()
    
    print("\nListing files in 'images' bucket:")
    list_files()
    
    print("\nDownloading file...")
    download_file()
    
    print("\nDeleting file...")
    delete_file()
